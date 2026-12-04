jest.mock('../src/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../src/status', () => ({ updateTransition: jest.fn() }));
jest.mock('../src/processItemDLH', () => ({ deadLetterHandler: jest.fn() }));
jest.mock('../src/metricsServer', () => ({
  __esModule: true,
  default: jest.fn(),
  getProcessItemSlotMetrics: jest.fn(),
}));
jest.mock('../src/metrics/processItem.slot.metrics', () => ({
  ProcessItemSlotMetrics: jest.fn(),
}));
jest.mock('../src/metrics/processItem.global.metrics', () => ({
  ProcessorGlobalMetrics: {
    getInstance: jest
      .fn()
      .mockReturnValue({ recordProcessingDuration: jest.fn() }),
    init: jest.fn(),
  },
}));

import { WorkItem, WorkStatus, OperationType } from '../src/definitions';
import { ProcessItemSlot } from '../src/processItem.slot';

const cr = (uid: string) => ({
  kind: 'FirestartrGithubGroup',
  metadata: { name: 'g', namespace: 'default', uid },
});

describe('work items are matched by UID, not only by name', () => {
  it('drops a MARKED_TO_DELETION work item when the CR was recreated with another UID', async () => {
    const processed = jest.fn();
    const workItem: any = {
      item: cr('uid-A'),
      // the API now returns the recreated CR
      getItem: async () => cr('uid-B'),
      process: async function* () {
        processed();
      },
      operation: OperationType.MARKED_TO_DELETION,
      workStatus: WorkStatus.PENDING,
      onDelete: () => {},
      handler: { itemPath: () => '' },
    };

    await new ProcessItemSlot(0).__run(workItem);

    expect(processed).not.toHaveBeenCalled();
    expect(workItem.workStatus).toBe(WorkStatus.FINISHED);
    // the stale item must not be replaced by the new CR
    expect(workItem.item.metadata.uid).toBe('uid-A');
  });

  it('still processes a work item whose UID matches the current CR', async () => {
    const processed = jest.fn();
    const workItem: any = {
      item: cr('uid-A'),
      getItem: async () => cr('uid-A'),
      process: async function* () {
        processed();
      },
      operation: OperationType.UPDATED,
      workStatus: WorkStatus.PENDING,
      onDelete: () => {},
      handler: { itemPath: () => '' },
    };

    await new ProcessItemSlot(0).__run(workItem);

    expect(processed).toHaveBeenCalled();
  });
});

describe('inform() merging', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { inform } = require('../src/informer');

  const pending = (uid: string, operation: OperationType): any => ({
    operation,
    item: cr(uid),
    workStatus: WorkStatus.PENDING,
    onDelete: () => {},
    upsertTime: 0,
  });

  it('does not turn a pending CREATED for UID B into MARKED_TO_DELETION for UID A', async () => {
    const last = pending('uid-B', OperationType.CREATED);

    const result = await inform(
      'githubgroups',
      cr('uid-A'),
      'onMarkedToDeletion',
      last,
    );

    expect(last.operation).toBe(OperationType.CREATED);
    expect(result.operation).toBe(OperationType.MARKED_TO_DELETION);
    expect(result.item.metadata.uid).toBe('uid-A');
  });

  it('still merges a deletion into a pending work item of the same CR', async () => {
    const last = pending('uid-A', OperationType.UPDATED);

    const result = await inform(
      'githubgroups',
      cr('uid-A'),
      'onMarkedToDeletion',
      last,
    );

    expect(result).toBeNull();
    expect(last.operation).toBe(OperationType.MARKED_TO_DELETION);
  });
});

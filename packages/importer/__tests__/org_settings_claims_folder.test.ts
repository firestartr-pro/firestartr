import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const mockGetOrgInfo = jest.fn();

jest.mock('github', () => ({
  __esModule: true,
  default: {org: {getOrgInfo: mockGetOrgInfo}},
}));

import {runImporter} from '../index';

const ORG = 'firestartr-test';
const CLAIM_FILE = `${ORG}-org-settings.yaml`;

describe('OrgSettingsClaim folder', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'org-settings-folder-'));
    fs.mkdirSync(path.join(dir, 'claims'));
    fs.mkdirSync(path.join(dir, 'crs'));
    mockGetOrgInfo.mockResolvedValue({billing_email: 'billing@example.com'});
  });

  afterEach(() => {
    fs.rmSync(dir, {recursive: true, force: true});
  });

  it('imports the claim into claims/orgsettings', async () => {
    const defaults = path.join(__dirname, 'fixtures', 'defaults');

    await runImporter(
      false,
      false,
      path.join(dir, 'claims'),
      path.join(dir, 'crs'),
      defaults,
      defaults,
      ORG,
      ['gh-org-settings,REGEXP=.*'],
    );

    expect(fs.readdirSync(path.join(dir, 'claims'))).toEqual(['orgsettings']);
    expect(fs.readdirSync(path.join(dir, 'claims', 'orgsettings'))).toEqual([
      CLAIM_FILE,
    ]);
  });
});

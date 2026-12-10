import type { Hook } from '@oclif/core';

import { markStart } from '../telemetry/clock.js';

/** Records when the process started running a command. */
const hook: Hook.Prerun = async () => {
  markStart();
};

export default hook;

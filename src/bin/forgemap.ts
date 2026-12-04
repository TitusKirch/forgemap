import { runMain } from 'citty';
import { rootCommand } from '../cli.ts';
import {
  afterCommand,
  REFRESH_COMMAND,
  refreshUpdateCheck
} from '../install/notice.ts';

const args = process.argv.slice(2);
if (args[0] === REFRESH_COMMAND) {
  await refreshUpdateCheck(args[1]);
} else {
  await runMain(rootCommand);
  afterCommand(args);
}

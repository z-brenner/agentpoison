// Whether an outside tool the tests compare against is installed. Tests that
// need one skip without it; CI installs them all.
import { execFileSync } from 'node:child_process';

export function have(cmd, args = ['--version']) {
  try {
    execFileSync(cmd, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

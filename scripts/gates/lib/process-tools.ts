import { execFileSync, type ChildProcess } from 'node:child_process';
import path from 'node:path';

function absoluteTool(file: string): string {
  // A Windows path rooted on the current drive still depends on the caller's cwd.
  if (!path.isAbsolute(file) || (process.platform === 'win32' && path.parse(file).root.length === 1)) {
    throw new Error('Gate tool paths must be fully qualified: ' + file);
  }

  return file;
}

export function gitExecutable(): string {
  const systemGit = process.platform === 'win32'
    ? path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'cmd', 'git.exe')
    : '/usr/bin/git';

  return absoluteTool(process.env.KT_GATE_GIT ?? systemGit);
}

/** POSIX callers spawn a dedicated process group so a timeout also stops its workers. */
export function stopGateProcess(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  try {
    if (process.platform === 'win32') {
      const taskkill = absoluteTool(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'));

      execFileSync(taskkill, ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    child.kill('SIGKILL');
  }
}

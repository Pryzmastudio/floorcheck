// Loaded before a program (node --require), this makes every browser it starts leave
// a helper behind: a process that outlives the browser and holds its output pipes,
// as Chrome's updater and crash handler can.

const childProcess = require('node:child_process');

const { spawn } = childProcess;

if (require.main === module) {
  const [command, ...args] = process.argv.slice(2);
  // Not in the folder of the test: Windows removes no folder that a process sits in.
  spawn(process.execPath, ['-e', 'setTimeout(() => {}, 90000)'], { cwd: __dirname, detached: true, stdio: ['ignore', 'inherit', 'inherit'] }).unref();
  spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit', 3, 4] }).on('exit', (code) => process.exit(code ?? 1));
} else {
  childProcess.spawn = (command, args, options) => (args?.includes('--remote-debugging-pipe')
    ? spawn(process.execPath, [__filename, command, ...args], options)
    : spawn(command, args, options));
}

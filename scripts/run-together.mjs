/**
 * Runs package.json scripts at the same time and fails if any of them fails.
 *
 *   node scripts/run-together.mjs lint format:check typecheck knip
 *
 * CI uses it for checks that don't depend on each other and mostly keep one
 * core busy each. Every script runs to the end whatever the others do, so one
 * run shows everything that needs fixing. Output is held back and printed a
 * script at a time, as each finishes, because lines from several at once can't
 * be read; on GitHub each script's output is a fold of its own.
 *
 * An argument can set variables for its script alone, and pass it arguments:
 *
 *   node scripts/run-together.mjs 'DATABASE_URL=postgres://… test:db --shard=1/2'
 *
 * Words are split on spaces, with no quoting: for anything that needs it, add
 * a script to package.json.
 */
import { spawn } from 'node:child_process';

const commands = process.argv.slice(2);
if (commands.length === 0) {
  console.error('Name at least one package.json script to run.');
  process.exit(1);
}

const onGitHub = process.env.GITHUB_ACTIONS === 'true';

function run(command) {
  const words = command.trim().split(/\s+/);
  const env = { ...process.env };
  while (/^[A-Z_][A-Z0-9_]*=/.test(words[0] ?? '')) {
    const [name, ...value] = words.shift().split('=');
    env[name] = value.join('=');
  }
  // What's printed leaves the variables out: they can hold a password.
  const label = `pnpm ${words.join(' ')}`;
  const started = performance.now();
  return new Promise((resolve) => {
    const output = [];
    const child = spawn('pnpm', ['run', ...words], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (chunk) => output.push(chunk));
    child.stderr.on('data', (chunk) => output.push(chunk));
    const finish = (ok, why) => {
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      const title = `${ok ? '✓' : '✗'} ${label} (${seconds}s${why ? `, ${why}` : ''})`;
      console.log(onGitHub ? `::group::${title}` : `\n${title}`);
      process.stdout.write(Buffer.concat(output));
      if (onGitHub) console.log('\n::endgroup::');
      resolve({ ok, label });
    };
    child.on('error', (error) => finish(false, error.message));
    // A script stopped by a signal has no exit code, and has not passed.
    child.on('close', (code, signal) =>
      finish(code === 0, code === 0 ? '' : (signal ?? `exit ${code}`)),
    );
  });
}

const failed = (await Promise.all(commands.map(run))).filter((result) => !result.ok);
for (const { label } of failed) {
  console.log(onGitHub ? `::error::${label} failed` : `${label} failed`);
}
process.exitCode = failed.length > 0 ? 1 : 0;

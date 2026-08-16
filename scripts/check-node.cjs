/*
 * Fails early, and legibly, when the wrong Node is in use.
 *
 * This machine's default `node` is v8, which cannot parse ESM `import` — so
 * running a script directly produces a bare "SyntaxError: Unexpected token
 * import" that says nothing about the real cause. CommonJS on purpose, so it
 * runs on old Node too.
 */
const major = Number(process.versions.node.split('.')[0]);

if (major < 20) {
  console.error(
    `\n  Node ${process.versions.node} is too old — this project needs Node 20+.\n\n` +
      `  Run:  nvm use\n\n` +
      `  If nvm is not loaded in this shell:\n` +
      `    export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"\n`
  );
  process.exit(1);
}

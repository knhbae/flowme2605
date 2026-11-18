const path = require('node:path');
const { createRequire } = require('node:module');

// Use the compiler already pinned by this repository's tsx dependency.
const fromTsx = createRequire(require.resolve('tsx/package.json'));
const esbuild = fromTsx('esbuild');
const entry = 'components/flow/task-unit/migration/migration.worker.ts';
const modelAssets = new Set([
  'docs/content-audit/2026-07-01-curated-source-app-seed-v1.json',
  'lib/flow/personal-workspace-poc-structure-template/snapshots/catalog-v1/flow-structure-template-catalog-v1.json',
  'lib/flow/integrated-poc/rea-pm/codec.cjs',
  'lib/flow/integrated-poc/vendor/text-model.cjs',
]);
const authConfig = 'lib/flow/integrated-poc/alpha-auth/config';
const localCommandValidator = 'lib/flow/integrated-poc/alpha-persistence/fake-server.ts';

function relative(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function allowedInput(file) {
  if (file === entry || modelAssets.has(file)) return true;
  if (!file.startsWith('lib/flow/') || !/\.tsx?$/.test(file)) return false;
  if (/(^|\/)(?:\.[^/]+|private|secrets?|credentials?|node_modules)(?:\/|$)/i.test(file)) return false;
  if (/(^|[/.\-_])(?:env|environment|backend|server)(?=[/.\-_]|$)/i.test(file)) return file === localCommandValidator;
  return true;
}

function isolateWorker(root) {
  return {
    name: 'task-unit-browser-boundary',
    setup(build) {
      build.onResolve({ filter: /.*/ }, args => {
        if (args.kind === 'entry-point') return;
        if (!args.path.startsWith('.')) throw Error('The TU worker only imports relative client sources');
        const file = relative(root, path.resolve(args.resolveDir, args.path)).replace(/\.ts$/, '');
        if (file === authConfig) {
          // Legacy validators share a file with unused login methods. Do not read auth/preflight config.
          // A reachable use of this import leaves an external reference, which fails the output check.
          return { path: 'tu-worker-excluded-login-config', external: true, sideEffects: false };
        }
      });
      build.onLoad({ filter: /.*/ }, args => {
        if (!allowedInput(relative(root, args.path))) throw Error('Invalid TU worker input ' + relative(root, args.path));
      });
    },
  };
}

module.exports = function compileTaskUnitWorker() {
  const done = this.async();
  const root = this.rootContext;
  if (relative(root, this.resourcePath) !== entry || this.resourceQuery !== '?tu-standalone') {
    done(Error('Invalid TU worker entry'));
    return;
  }
  this.cacheable(true);
  this.addBuildDependency(__filename);
  this.addBuildDependency(fromTsx.resolve('esbuild/package.json'));
  this.addBuildDependency(path.join(root, 'package-lock.json'));
  esbuild.build({
    absWorkingDir: root, entryPoints: [entry], bundle: true, platform: 'browser', format: 'esm',
    target: 'es2022', treeShaking: true, minify: true, legalComments: 'none', sourcemap: false,
    write: false, metafile: true, logLevel: 'silent', tsconfigRaw: {}, plugins: [isolateWorker(root)],
  }).then(result => {
    const [asset] = result.outputFiles, [output] = Object.values(result.metafile.outputs);
    if (result.outputFiles.length !== 1 || !output || output.imports.length) throw Error('The TU worker must be one self-contained script');
    for (const input of Object.keys(result.metafile.inputs)) {
      if (!allowedInput(input)) throw Error('Unexpected TU worker dependency');
      this.addDependency(path.resolve(root, input));
    }
    if (/\b(?:process|import\.meta)\.env\b|\b(?:fetch|importScripts)\s*\(|\bXMLHttpRequest\b/.test(asset.text)) {
      throw Error('The TU worker must compute without environment or network access');
    }
    return Buffer.from(asset.contents);
  }).then(bytes => done(null, bytes), error => done(error));
};

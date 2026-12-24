import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { build } from 'esbuild';
import { copyFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from './manifest.json';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const app = new URL(env.VITE_APP_URL || 'http://localhost:3000');
  const api = new URL(env.VITE_API_BASE_URL || (env.VITE_APP_URL ? app.origin : 'http://localhost:4000'));
  if (api.origin !== app.origin && !(api.hostname === 'localhost' && app.hostname === 'localhost')) {
    throw new Error('Use the same origin for the JobJourney dashboard and API.');
  }
  for (const url of [app, api]) {
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) {
      throw new Error('JobJourney needs HTTPS outside localhost.');
    }
  }

  const define = {
    'import.meta.env.VITE_APP_URL': JSON.stringify(app.origin),
    'import.meta.env.VITE_API_BASE_URL': JSON.stringify(api.origin),
  };
  return {
    define,
    plugins: [react(), {
      name: 'extension-files',
      buildStart() {
        for (const file of ['manifest.json', 'src/content/styles.css', 'src/content/index.ts', 'src/content/job.ts',
          'src/content/sites.ts', 'src/content/structured.ts', 'src/content/salary.ts', 'src/content/labels.ts']) {
          this.addWatchFile(resolve(file));
        }
      },
      async writeBundle({ dir = 'dist' }) {
        const config = { ...manifest, host_permissions: [app.protocol + '//' + app.hostname + '/*'] };
        writeFileSync(resolve(dir, 'manifest.json'), JSON.stringify(config, null, 2));
        copyFileSync('src/content/styles.css', resolve(dir, 'save-button.css'));
        copyFileSync('../jobjourney/public/icons/icon-192.png', resolve(dir, 'icons/jobjourney.png'));
        // Chrome runs both page scripts as classic scripts, without module imports.
        const common = { define, bundle: true, minify: mode === 'production' };
        await build({ ...common, entryPoints: ['src/content/index.ts'], outfile: resolve(dir, 'save-button.js') });
        await build({
          ...common, entryPoints: ['src/content/job.ts'], outfile: resolve(dir, 'capture.js'),
          globalName: 'JobJourneyCapture',
          // executeScript returns the last expression in the isolated world.
          footer: { js: 'JobJourneyCapture.readJob();' },
        });
      },
    }],
    build: {
      rollupOptions: {
        input: { popup: resolve('popup.html'), background: resolve('src/background/index.ts') },
        output: { entryFileNames: '[name].js' },
      },
    },
  };
});

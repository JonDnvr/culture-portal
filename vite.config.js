import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * This deployment's Supabase project. Both values are public by design: they
 * end up inside the web page whatever you do, and row level security is what
 * protects the data. Keeping them here means the host needs no environment
 * variables, which removes the easiest way to deploy a broken site.
 *
 * Never put the secret key (sb_secret_...) or the service role key here.
 *
 * A variable set on the host still wins, so a second deployment pointing at a
 * different project only has to set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.
 */
const PRODUCTION = {
  VITE_SUPABASE_URL: 'https://scypggscxntpaakdjelr.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'sb_publishable_L4cSuNhddUyR2JrsYpMKpQ_fIgQrqEu'
};

export default defineConfig(({ command }) => {
  // A hosted build gets the production values unless the host sets its own.
  // `npm run dev` needs them too: use `vite --mode staging` with .env.staging.
  if (command === 'build') {
    for (const [key, value] of Object.entries(PRODUCTION)) {
      if (!process.env[key]) process.env[key] = value;
    }
  }

  return {
  plugins: [react()],
  // Absolute paths: Cloudflare Pages serves index.html for unknown routes, and
  // relative asset paths would resolve against the fake route.
  base: '/',
  server: { port: 5173, open: true },
  build: {
    outDir: 'dist',
    // Hashed file names let the CDN cache assets forever; splitting the
    // dependencies out means an app change does not re-download React or
    // the Supabase client.
    rollupOptions: {
      output: {
        // Libraries apart, the portal's core (what every page needs) apart, the
        // parts screens share apart, and each big screen in its own file: a
        // change to one screen re-downloads only that file. Every module is
        // named, so no screen's file pulls in another's code.
        manualChunks(id) {
          const p = id.split('\\').join('/');
          if (/node_modules\/(react|react-dom|scheduler)\//.test(p)) return 'react';
          if (p.includes('node_modules/@supabase/')) return 'supabase';
          if (p.includes('node_modules/')) return undefined;
          if (/\/src\/lib\/(periods|versions|filters|agenda|ties|sessionScope)\.js$/.test(p)) return 'parts';
          if (/\/src\/(main|App)\.jsx$/.test(p) || p.includes('/src/lib/') || p.includes('/supabase/functions/_shared/')) return 'core';
          if (/\/src\/components\/(ui|badges|badgeDetails|MilesButton)\.jsx$/.test(p)) return 'core';
          if (/\/src\/views\/(Home|HomeBadges|PulseCheck|Profile)\.jsx$/.test(p)) return 'core';
          if (p.includes('/src/components/') && !/\/(Miles|FilterPeriod)\.jsx$/.test(p)) return 'parts';
          const view = p.match(/\/src\/views\/(Cadence|RecordEditor|Connection|TrophyWall|LiveSession|Details|Behavior|Rhythms|TeamPage)\.jsx$/);
          if (view) {
            return { Cadence: 'practice', RecordEditor: 'practice', Connection: 'recognize', TrophyWall: 'recognize', LiveSession: 'live',
              Details: 'details', Behavior: 'behavior', Rhythms: 'rhythms', TeamPage: 'rhythms' }[view[1]];
          }
          return undefined;
        },
        entryFileNames: 'assets/[name].[hash].js',
        chunkFileNames: 'assets/[name].[hash].js',
        assetFileNames: 'assets/[name].[hash].[ext]'
      }
    },
    sourcemap: false,
    reportCompressedSize: false
  }
};
});

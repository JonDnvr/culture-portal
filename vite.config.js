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
    // Hashed file names let the CDN cache assets forever; keeping React and the
    // Supabase client in their own files means an app change does not
    // re-download them. Nothing else is chunked by hand: the React.lazy imports
    // split the screens, and Rollup shares what they have in common. Hand-made
    // groups of the portal's own modules once imported each other in a loop,
    // which made a production build fail to start (npm run smoke checks for it).
    // The portal, the surveys app that Cloudflare serves at /checks, and the public pages (plain script, no React).
    rollupOptions: {
      input: {
        index: 'index.html', checks: 'checks.html', 'team-culture': 'team-culture.html',
        'build-your-culture': 'build-your-culture.html', 'inspirational-leadership': 'inspirational-leadership.html',
        'leadership-maturity': 'leadership-maturity.html',
        start: 'start.html', pricing: 'pricing.html'
      },
      output: {
        manualChunks(id) {
          const p = id.split('\\').join('/');
          if (/node_modules\/(react|react-dom|scheduler)\//.test(p)) return 'react';
          if (p.includes('node_modules/@supabase/')) return 'supabase';
          return undefined;
        },
        // A dash since R11.10.1 (was a dot): addresses no browser has a bad stored copy of.
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]'
      }
    },
    sourcemap: false,
    reportCompressedSize: false
  }
};
});

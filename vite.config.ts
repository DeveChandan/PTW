import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig(({ mode, command }) => {
  // Load environment variables based on current mode
  const env = loadEnv(mode, process.cwd(), '');

  if (command === 'build' && env.VITE_ODATA_BASE_URL && (!env.VITE_ODATA_BASE_URL.startsWith('/sap/') || env.VITE_ODATA_BASE_URL.startsWith('//'))) {
    throw new Error('BSP builds require a same-system /sap/ OData path, not a hostname or localhost URL.');
  }
  const sapTarget = env.VITE_SAP_TARGET || 'https://vhgfldevci.sap.gfl.co.in:44300';
  const sapClient = env.VITE_SAP_CLIENT || undefined;
  const proxyHeaders = sapClient ? { 'sap-client': sapClient } : undefined;

  return {
    plugins: [
      react(),
      VitePWA({
        base: './',
        scope: './',
        registerType: 'autoUpdate',
        injectRegister: 'inline',
        includeAssets: ['GFL-Logo.webp', 'fonts/*.woff2', 'fonts/*.ttf'],
        manifest: {
          name: 'GFL ChemSafe Permit To Work',
          short_name: 'GFL PTW',
          start_url: './',
          scope: './',
          display: 'standalone',
          background_color: '#f8fafc',
          theme_color: '#006398',
          icons: [
            {
              src: './GFL-Logo.webp',
              sizes: '192x192',
              type: 'image/webp'
            }
          ]
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,woff2,webp,png,svg}'],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [/^\/sap\/opu\//, /^\/sap\/bc\/ui2\//, /^\/sap\/public\//],
          runtimeCaching: [
            {
              urlPattern: ({ url }) => url.pathname.startsWith('/sap/'),
              handler: 'NetworkOnly'
            }
          ]
        },
        devOptions: {
          enabled: false
        }
      })
    ],
    // CRITICAL FOR SAP BSP:
    // Forces all asset references (<script src="./assets/...">) to be relative.
    // In SAP BSP, the app is served under /sap/bc/bsp/sap/<app_name>/
    base: './',

    // BSP MIME responses may declare a legacy code page. Escaping Unicode
    // preserves UI punctuation and symbols regardless of that response charset.
    esbuild: {
      charset: 'ascii'
    },

    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@core': path.resolve(__dirname, './src/core'),
        '@shared': path.resolve(__dirname, './src/shared'),
        '@features': path.resolve(__dirname, './src/features')
      }
    },

    server: {
      port: 5173,
      strictPort: true,
      open: true,
      proxy: {
        // Proxy SAP OData V4 Services
        '/sap/opu/odata4': {
          target: sapTarget,
          changeOrigin: true,
          cookieDomainRewrite: { '*': '' },
          cookiePathRewrite: { '*': '/' },
          secure: false,
          ...(proxyHeaders ? { headers: proxyHeaders } : {}),
          configure: (proxy) => {
            proxy.on('proxyRes', (proxyRes) => {
              const sc = proxyRes.headers['set-cookie'];
              if (sc && Array.isArray(sc)) {
                proxyRes.headers['set-cookie'] = sc.map((c) =>
                  c.replace(/;\s*Secure/gi, '').replace(/;\s*SameSite=\w+/gi, '; SameSite=Lax')
                );
              }
            });
            proxy.on('error', (err, _req, res) => {
              if (res && 'writeHead' in res && !(res as any).headersSent) {
                (res as any).writeHead(503, { 'Content-Type': 'application/json' });
                (res as any).end(JSON.stringify({
                  error: 'SAP_GATEWAY_OFFLINE',
                  message: `Cannot connect to SAP Gateway (${sapTarget}): ${err.message}. Please verify VPN connection.`
                }));
              }
            });
          }
        },
        // Proxy SAP User Info and Fiori Launchpad Services
        '/sap/bc/ui2': {
          target: sapTarget,
          changeOrigin: true,
          cookieDomainRewrite: { '*': '' },
          cookiePathRewrite: { '*': '/' },
          secure: false,
          ...(proxyHeaders ? { headers: proxyHeaders } : {}),
          configure: (proxy) => {
            proxy.on('proxyRes', (proxyRes) => {
              const sc = proxyRes.headers['set-cookie'];
              if (sc && Array.isArray(sc)) {
                proxyRes.headers['set-cookie'] = sc.map((c) =>
                  c.replace(/;\s*Secure/gi, '').replace(/;\s*SameSite=\w+/gi, '; SameSite=Lax')
                );
              }
            });
            proxy.on('error', (err, _req, res) => {
              if (res && 'writeHead' in res && !(res as any).headersSent) {
                (res as any).writeHead(503, { 'Content-Type': 'application/json' });
                (res as any).end(JSON.stringify({
                  error: 'SAP_GATEWAY_OFFLINE',
                  message: `Cannot connect to SAP Gateway (${sapTarget}): ${err.message}. Please verify VPN connection.`
                }));
              }
            });
          }
        },
        '/sap/public': {
          target: sapTarget,
          changeOrigin: true,
          secure: false,
          cookieDomainRewrite: { '*': '' },
          cookiePathRewrite: { '*': '/' }
        },
        // Proxy generic SAP ICF services (MIME repository, authentication)
        '/sap/bc': {
          target: sapTarget,
          changeOrigin: true,
          cookieDomainRewrite: { '*': '' },
          cookiePathRewrite: { '*': '/' },
          secure: false,
          ...(proxyHeaders ? { headers: proxyHeaders } : {}),
          configure: (proxy) => {
            proxy.on('proxyRes', (proxyRes) => {
              const sc = proxyRes.headers['set-cookie'];
              if (sc && Array.isArray(sc)) {
                proxyRes.headers['set-cookie'] = sc.map((c) =>
                  c.replace(/;\s*Secure/gi, '').replace(/;\s*SameSite=\w+/gi, '; SameSite=Lax')
                );
              }
            });
            proxy.on('error', (err, _req, res) => {
              if (res && 'writeHead' in res && !(res as any).headersSent) {
                (res as any).writeHead(503, { 'Content-Type': 'application/json' });
                (res as any).end(JSON.stringify({
                  error: 'SAP_GATEWAY_OFFLINE',
                  message: `Cannot connect to SAP Gateway (${sapTarget}): ${err.message}. Please verify VPN connection.`
                }));
              }
            });
          }
        }
      }
    },

    build: {
      outDir: 'dist',
      // Keep the icon font inside CSS: BSP uploaders can skip or corrupt WOFF2 MIME files.
      assetsInlineLimit: (filePath) =>
        filePath.replace(/\\/g, '/').endsWith('/material-symbols-outlined.subset.woff2') ? true : undefined,
      sourcemap: mode === 'development',
      rollupOptions: {
        output: {
          // Keep chunk filenames clean and predictable for SAP MIME repository
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash].[ext]'
        }
      }
    }
  };
});

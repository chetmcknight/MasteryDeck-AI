import path from 'path';
import { defineConfig } from 'vite';


export default defineConfig(() => {
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
        proxy: {
          '/api/': 'http://127.0.0.1:8080',
          '/api-proxy/': 'http://127.0.0.1:8080',
        },
      },
      plugins: [],
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});

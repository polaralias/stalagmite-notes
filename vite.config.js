import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: [{
      find: /^@automerge\/automerge-subduction$/,
      // Use the web initializer so wasm-bindgen imports and Repo's slim
      // entry share the same JS classes in this browser bundle.
      replacement: fileURLToPath(new URL(
        './node_modules/@automerge/automerge-subduction/dist/esm/web.js', import.meta.url
      ))
    }]
  }
});

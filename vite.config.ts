import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { localConnectorApi } from "./devConnectorApi";

export default defineConfig({
  plugins: [react(), localConnectorApi()],
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
  },
});

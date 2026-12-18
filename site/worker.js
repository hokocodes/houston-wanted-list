// Serve the static site files in public/ for Sites (Cloudflare Workers).
export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  },
};

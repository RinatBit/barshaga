import worker from "../worker/index.mjs";

const AI_BUDGET = { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) };

export default {
  fetch: (request, env) => worker.fetch(request, { AI_BUDGET, ...env })
};

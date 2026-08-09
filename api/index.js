// Vercel discovers functions in this directory. The application itself is
// TypeScript under src/ and is compiled to dist/ by the `vercel-build` script,
// which the platform runs before bundling this file — so the handler is loaded
// from the same compiled output that `npm start` would run, rather than being
// type-stripped a second time by a different toolchain.
module.exports = require('../dist/serverless.js').default;

import "dotenv/config";
import { app } from "./app.js";
import { railSummary } from "./payments.js";

const port = Number(process.env.PORT || 4040);
app.listen(port, () => {
  console.log(`x402-approval-page listening on :${port}`);
  for (const line of railSummary()) console.log(line);
  console.log("  paid routes:");
  console.log("    GET  /requests/:id          $0.001   signed approval outcome");
  console.log("    POST /requests/:id/approve  the request's own amount   the human's payment = the approval");
  console.log("  free routes: POST /requests, POST /requests/:id/decline, POST /verify,");
  console.log("               GET /a/:id (the human's page), GET /requests, GET /health");
  console.log(`  demo page:  http://localhost:${port}/`);
  console.log("  discovery:  GET /.well-known/x402, /skill.md");
});

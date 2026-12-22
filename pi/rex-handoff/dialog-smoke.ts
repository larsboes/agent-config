// Disposable project fixture for the live smoke test, not a controller dependency.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  pi.on("before_agent_start", async (event, ctx) => {
    if (ctx.mode === "tui" && process.env.PI_HANDOFF_CONTROL_SESSION &&
      event.messageType === "user" && event.prompt.includes("REX_HANDOFF_DIALOG_SMOKE")) {
      await ctx.ui.confirm("Rex handoff smoke dialog", "Choose either answer in this pane to continue the harmless smoke prompt.");
    }
  });
}

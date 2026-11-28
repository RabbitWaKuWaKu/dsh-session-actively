/**
 * Host half of the active-sessions bundle.
 *
 * The bundle adds one Client surface only: a left-sidebar page that lists the
 * Sessions this DSH is running right now on top, and every other Session below
 * ordered by its last activity, opening one on click. All of its data is read
 * from the existing Client Session and Workspace controllers, so the Host half
 * registers no service, projection, RPC, tool, or model-facing surface and has
 * nothing to apply.
 */
export function apply() {}

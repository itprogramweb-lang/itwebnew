// Turns the checks of a browser run into an exit code, so that a run that stopped early or found a problem is not "passed".
export function failures(checks) {
  const out = [];
  const visit = (value, path) => {
    if (path === "admin_pages") return; // contrast readings of the older admin pages: kept for comparison, not a verdict
    const key = path.split("/").pop();
    if (Array.isArray(value)) {
      if ((key.startsWith("a11y_") || key === "phone_pages_overflowing" || /low_?contrast/i.test(key) || /^(responsive|server_roles)\//.test(path)) && value.length) out.push(`${path}: ${JSON.stringify(value).slice(0, 300)}`);
      else value.forEach((v, i) => { if (v && typeof v === "object") visit(v, `${path}/${i}`); });
    } else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) visit(v, path ? `${path}/${k}` : k);
    } else if (key === "error") out.push(`${path}: ${value}`);
    else if (key === "errorBox") { if (value) out.push(path); }
    else if (/overflow/.test(key) && typeof value === "number") { if (value > 0) out.push(`${path}: ${value}px`); }
    else if (value === false) out.push(path);
  };
  visit(checks, "");
  return out;
}

export function finish(checks) {
  console.log(JSON.stringify(checks, null, 1));
  const failed = failures(checks);
  console.log(failed.length ? `FAILED (${failed.length})\n${failed.map((f) => "  " + f).join("\n")}` : "PASSED");
  process.exit(failed.length ? 1 : 0);
}

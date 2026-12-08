/**
 * Keep the public URL as the Supabase client identity (including its cookie
 * name), while the server talks to the local gateway when configured.
 */
export function fetchSupabaseInternally(input: RequestInfo | URL, init?: RequestInit) {
  const internal = process.env.SUPABASE_INTERNAL_URL;
  if (!internal) return fetch(input, init);

  const publicUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  let internalUrl: URL;
  try {
    internalUrl = new URL(internal);
  } catch {
    throw new Error("Invalid local Supabase gateway configuration");
  }
  if (
    internalUrl.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(internalUrl.hostname.toLowerCase()) ||
    internalUrl.username || internalUrl.password || internalUrl.pathname !== "/" ||
    internalUrl.search || internalUrl.hash ||
    !["18569", "8080"].includes(internalUrl.port) || !publicUrl
  ) {
    throw new Error("Invalid local Supabase gateway configuration");
  }

  const request = new Request(input, init);
  const publicOrigin = new URL(publicUrl).origin;
  const url = new URL(request.url);
  if (url.origin !== publicOrigin) {
    throw new Error("Unexpected outbound URL in Supabase client");
  }

  const target = new URL(`http://127.0.0.1:${internalUrl.port}`);
  target.pathname = url.pathname;
  target.search = url.search;
  return fetch(new Request(target, request), { redirect: "error" });
}

// Rooms (a Durable Object) and the timer for notifications can't run on Pages, so the Worker answers everything
// under /api/. It gets the request unchanged, with this site's address, which its same-origin checks rely on.
export const onRequest = ({ request, env }) => env.SITE.fetch(request);

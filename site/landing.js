// Invite and new-password links made before 0.3.0 look like /#/join/<code>. The server never sees the part after #,
// so it sends them here; this passes them on to the app.
if (location.hash.startsWith('#/')) location.replace('/?signin' + location.hash);

export function mergeChatMessages(existing, incoming) {
  const messages = new Map();
  for (const message of [...existing, ...incoming]) {
    messages.set(String(message._id), message);
  }
  return [...messages.values()].sort((a, b) =>
    new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
}

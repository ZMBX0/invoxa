export function reownProjectId(value: string | undefined) {
  const id = value?.trim();
  return id && /^[0-9a-f]{32}$/i.test(id) ? id : undefined;
}

/** True when `source` declares `name` only as an interface or type alias (not merged with a class, enum, function or const). */
export function declaresOnlyType(source, name) {
  const type = new RegExp(String.raw`export\s+(?:declare\s+)?(?:interface|type)\s+${name}\b`, 'u');
  const value = new RegExp(String.raw`export\s+(?:declare\s+)?(?:abstract\s+)?(?:class|enum|const|let|var|function)\s+${name}\b`, 'u');

  return type.test(source) && !value.test(source);
}

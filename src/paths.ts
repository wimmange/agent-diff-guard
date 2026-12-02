function normalize(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '');
}

function globToRegExpSource(glob: string): string {
  let source = '';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index];
    if (char === '*') {
      if (glob[index + 1] === '*') {
        index += 1;
        if (glob[index + 1] === '/') {
          index += 1;
          source += '(?:.*/)?';
        } else {
          source += '.*';
        }
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(char)) {
      source += `\\${char}`;
    } else {
      source += char;
    }
  }
  return source;
}

/**
 * Match a repository-relative path against a policy pattern.
 *
 * Supported forms:
 *   "src/"        directory prefix
 *   "src/index.ts" exact path (or directory prefix)
 *   ".env"        basename anywhere in the tree
 *   "**\\/*.pem"    glob, with "*", "**" and "?"
 */
export function matchPath(filePath: string, pattern: string): boolean {
  const target = normalize(filePath);
  const rawPattern = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  const isDirectory = rawPattern.endsWith('/');
  const glob = isDirectory ? rawPattern.slice(0, -1) : rawPattern;
  if (glob === '') return false;

  if (!/[*?]/.test(glob)) {
    if (isDirectory || glob.includes('/')) return target === glob || target.startsWith(`${glob}/`);
    return target === glob || target.startsWith(`${glob}/`) || target.split('/').pop() === glob;
  }

  const expression = new RegExp(`^${globToRegExpSource(glob)}$`);
  if (expression.test(target)) return true;
  if (!glob.includes('/')) {
    const basename = target.split('/').pop();
    return basename !== undefined && expression.test(basename);
  }
  return false;
}

export function matchesAny(filePath: string, patterns: string[]): boolean {
  return patterns.some((pattern) => matchPath(filePath, pattern));
}

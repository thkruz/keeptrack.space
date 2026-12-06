// The build cleans this directory. Limit the hook override to its temporary directories.
const smokeDir = process.env.KEEPTRACK_SMOKE_DIR;

if (smokeDir !== undefined && !/^\.smoke-dist-[A-Za-z0-9]{6}$/u.test(smokeDir)) {
  throw new Error('Invalid smoke build directory');
}

export const buildDirectory = smokeDir ?? 'dist';

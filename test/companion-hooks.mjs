// Loader hooks (module.register) that give a Companion mod the stand-in in companion-stub.mjs for the
// modules only the Herdr app has.
const STUBBED = new Set(['herdr', 'gpui-kit', 'gpui-base']);
const stub = new URL('./companion-stub.mjs', import.meta.url).href;

export async function resolve(specifier, context, next) {
  if (STUBBED.has(specifier)) return { url: stub, shortCircuit: true };
  return next(specifier, context);
}

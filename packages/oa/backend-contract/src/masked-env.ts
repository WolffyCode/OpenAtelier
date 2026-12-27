/**
 * Stands for an environment value of a provider that is set and that the interface may not see, which is any that is not
 * known to be harmless. Handed back in
 * `providers.save` it means that the value stays as it is.
 */
export const MASKED_ENV = '__OPENATELIER_MASKED_ENV__'

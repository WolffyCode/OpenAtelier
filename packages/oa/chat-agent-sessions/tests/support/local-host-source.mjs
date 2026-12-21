/** Gives the directory the local Host's identity until the deployment does. */
export const name = 'fixtureHostSource'
export const inject = ['localHostIdentity']

export async function apply(ctx) {
  const { id, name: hostName } = await ctx.localHostIdentity.describe()
  ctx.provide('oaHostSource', { local: () => ({ id, name: hostName, isLocal: true, online: true }) })
}

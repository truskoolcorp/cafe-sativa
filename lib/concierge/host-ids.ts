export const HOST_IDS = ['laviche', 'ginger', 'ahnika', 'zaria', 'aurelio', 'andromeda'] as const
export type HostId = (typeof HOST_IDS)[number]
export function isHostId(value: unknown): value is HostId {
  return typeof value === 'string' && (HOST_IDS as readonly string[]).includes(value)
}
export function isRoomHost(host: unknown): host is 'aurelio' | 'andromeda' {
  return host === 'aurelio' || host === 'andromeda'
}

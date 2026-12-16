/**
 * What the canvas keeps on this device only (`localStorage` in the window, a fake in tests): which gesture hints were
 * shown, and the canvas this client showed last. Everything shared by the windows lives on the Host.
 * @module
 */

/** The device's key-value storage. */
export type DeviceStorage = Pick<Storage, 'getItem' | 'setItem'>

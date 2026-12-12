import type { Ctx } from './index'
import { run } from './run'
import * as photos from '../utils/photos'
import * as plant from '../utils/plant'

/** Plant and photo commands of dossier 5.9. Resolvers only pass arguments on; the work is in `utils/`. */

type A = Record<string, any>

export const plantTypeDefs = {
  inputs: `
    input TransferCountInput { orderId: ID!, pieceCount: Int! }
  `,
  query: `
    plantBoard(locationId: ID): CommandResult!
    assemblyBoard(locationId: ID): CommandResult!
    transferBoard(locationId: ID): CommandResult!
    outsourceBoard(includeReturned: Boolean): CommandResult!
    alterationQueue(status: String, mine: Boolean, locationId: ID, take: Int): CommandResult!
  `,
  mutation: `
    scanGarments(stage: String!, mode: String, codes: [String!]!, locationId: ID): CommandResult!
    sendBackGarment(code: String!, reason: String!, note: String): CommandResult!
    assembleGarment(code: String!, locationId: ID): CommandResult!
    emptyAssemblySlot(slotId: ID, number: Int, locationId: ID): CommandResult!
    createTransfer(orderIds: [ID!]!, toLocationId: ID!, fromLocationId: ID): CommandResult!
    departTransfer(transferId: ID!, pieceCount: Int, bagCount: Int, driverId: ID): CommandResult!
    receiveTransfer(transferId: ID!, pieceCount: Int!, bagCount: Int, orders: [TransferCountInput!], note: String): CommandResult!
    cancelTransfer(transferId: ID!, orderIds: [ID!]): CommandResult!
    sendOut(codes: [String!]!, vendorId: ID!, dueBackAt: String, vendorReference: String, note: String): CommandResult!
    receiveBack(jobId: ID!, codes: [String!], costAmount: Int, note: String): CommandResult!
    setAlterationTask(taskId: ID!, status: String, assignedToId: ID, vendorId: ID, detail: String, dueAt: String): CommandResult!
    addOrderPhoto(orderId: ID!, kind: String, garmentId: ID, issueId: ID, stopId: ID, image: Upload!): CommandResult!
    removeOrderPhoto(photoId: ID!): CommandResult!
  `,
}

const q = <I>(fn: (prisma: Ctx['prisma'], session: Ctx['session'], input: I) => Promise<unknown>) => (_: unknown, args: A, ctx: Ctx) => run(() => fn(ctx.prisma, ctx.session, args as I))
// sudo: the photo file field denies every generic read and write; the commands have checked the caller, and only they reach the file store.
const files = (ctx: Ctx) => ctx.sudo().files('dc_files') as photos.FileStore

export const plantResolvers = {
  Query: {
    plantBoard: q(plant.plantBoard),
    assemblyBoard: q(plant.assemblyBoard),
    transferBoard: q(plant.transferBoard),
    outsourceBoard: q(plant.outsourceBoard),
    alterationQueue: q(plant.alterationQueue),
  },
  Mutation: {
    scanGarments: q(plant.scanGarments),
    sendBackGarment: q(plant.sendBackGarment),
    assembleGarment: q(plant.assembleGarment),
    emptyAssemblySlot: q(plant.emptyAssemblySlot),
    createTransfer: q(plant.createTransfer),
    departTransfer: q(plant.departTransfer),
    receiveTransfer: q(plant.receiveTransfer),
    cancelTransfer: q(plant.cancelTransfer),
    sendOut: q(plant.sendOut),
    receiveBack: q(plant.receiveBack),
    // Dossier name `updateAlterationTask` is taken by the generated list mutation, so the command is `setAlterationTask`.
    setAlterationTask: q(plant.setAlterationTask),
    addOrderPhoto: (_: unknown, args: A, ctx: Ctx) => run(() => photos.addOrderPhoto(ctx.prisma, ctx.session, args as photos.PhotoInput, files(ctx))),
    removeOrderPhoto: (_: unknown, args: A, ctx: Ctx) => run(() => photos.removeOrderPhoto(ctx.prisma, ctx.session, args as { photoId: string }, files(ctx))),
  },
}

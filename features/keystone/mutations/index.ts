import { mergeSchemas } from '@graphql-tools/schema'
import type { GraphQLSchema } from 'graphql'
import type { PrismaClient } from '@prisma/client'

import redirectToInit from './redirectToInit'
import type { Session } from '../access'
import { counterResolvers, counterTypeDefs } from './counter'
import { moneyResolvers, moneyTypeDefs } from './money'
import { plantResolvers, plantTypeDefs } from './plant'
import { customerResolvers, customerTypeDefs, slotsResolvers, slotsTypeDefs } from './customer'
import { deliveryResolvers, deliveryTypeDefs } from './delivery'
import { accountsResolvers, accountsTypeDefs } from './accounts'

const graphql = String.raw

export type Ctx = { prisma: PrismaClient; session?: Session; sudo(): any }

export function extendGraphqlSchema(baseSchema: GraphQLSchema) {
  return mergeSchemas({
    schemas: [baseSchema],
    typeDefs: graphql`
      type CommandResult { success: Boolean!, error: String, data: JSON }
      ${counterTypeDefs.inputs}
      ${plantTypeDefs.inputs}
      ${deliveryTypeDefs.inputs}
      ${customerTypeDefs.inputs}
      ${accountsTypeDefs.inputs}
      type Query {
        redirectToInit: Boolean
        ${counterTypeDefs.query}
        ${moneyTypeDefs.query}
        ${plantTypeDefs.query}
        ${deliveryTypeDefs.query}
        ${customerTypeDefs.query}
        ${slotsTypeDefs.query}
        ${accountsTypeDefs.query}
      }
      type Mutation {
        ${counterTypeDefs.mutation}
        ${moneyTypeDefs.mutation}
        ${plantTypeDefs.mutation}
        ${deliveryTypeDefs.mutation}
        ${customerTypeDefs.mutation}
        ${accountsTypeDefs.mutation}
      }
    `,
    resolvers: {
      Query: { redirectToInit, ...counterResolvers.Query, ...moneyResolvers.Query, ...plantResolvers.Query, ...deliveryResolvers.Query, ...customerResolvers.Query, ...slotsResolvers.Query, ...accountsResolvers.Query },
      Mutation: { ...counterResolvers.Mutation, ...moneyResolvers.Mutation, ...plantResolvers.Mutation, ...deliveryResolvers.Mutation, ...customerResolvers.Mutation, ...accountsResolvers.Mutation },
    },
  })
}

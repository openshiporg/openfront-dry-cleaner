import { mergeSchemas } from '@graphql-tools/schema'
import type { GraphQLSchema } from 'graphql'
import type { PrismaClient } from '@prisma/client'

import redirectToInit from './redirectToInit'
import type { Session } from '../access'
import { counterResolvers, counterTypeDefs } from './counter'
import { moneyResolvers, moneyTypeDefs } from './money'

const graphql = String.raw

export type Ctx = { prisma: PrismaClient; session?: Session; sudo(): any }

export function extendGraphqlSchema(baseSchema: GraphQLSchema) {
  return mergeSchemas({
    schemas: [baseSchema],
    typeDefs: graphql`
      type CommandResult { success: Boolean!, error: String, data: JSON }
      ${counterTypeDefs.inputs}
      type Query {
        redirectToInit: Boolean
        ${counterTypeDefs.query}
        ${moneyTypeDefs.query}
      }
      type Mutation {
        ${counterTypeDefs.mutation}
        ${moneyTypeDefs.mutation}
      }
    `,
    resolvers: {
      Query: { redirectToInit, ...counterResolvers.Query, ...moneyResolvers.Query },
      Mutation: { ...counterResolvers.Mutation, ...moneyResolvers.Mutation },
    },
  })
}

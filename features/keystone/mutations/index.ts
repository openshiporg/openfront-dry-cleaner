import { mergeSchemas } from '@graphql-tools/schema'
import type { GraphQLSchema } from 'graphql'
import type { PrismaClient } from '@prisma/client'

import redirectToInit from './redirectToInit'
import type { Session } from '../access'
import { counterResolvers, counterTypeDefs } from './counter'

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
      }
      type Mutation {
        ${counterTypeDefs.mutation}
      }
    `,
    resolvers: {
      Query: { redirectToInit, ...counterResolvers.Query },
      Mutation: { ...counterResolvers.Mutation },
    },
  })
}

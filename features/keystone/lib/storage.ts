import path from 'node:path'

import type { StorageConfig } from '@keystone-6/core/types'

/**
 * Photos (intake, damage, proof, claim) and the store logo. S3-compatible
 * storage when its bucket is set, otherwise files on the server's disk under
 * UPLOAD_DIR. Either way the bytes are read only through `/api/files/<kind>/<id>`,
 * which checks who is asking.
 */
export function fileStorage(type: 'file' | 'image' = 'file', env: NodeJS.ProcessEnv = process.env): StorageConfig {
  if (env.S3_BUCKET_NAME) {
    return {
      kind: 's3',
      type,
      bucketName: env.S3_BUCKET_NAME,
      region: env.S3_REGION || 'us-east-1',
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      endpoint: env.S3_ENDPOINT || undefined,
      forcePathStyle: true,
      signed: { expiry: 3600 },
    } as StorageConfig
  }
  return {
    kind: 'local',
    type,
    storagePath: uploadDir(type, env),
    // Not a public path: the guarded route above serves the bytes.
    generateUrl: (file: string) => `/api/files/stored${file}`,
    serverRoute: null,
  } as StorageConfig
}

export function uploadDir(type: 'file' | 'image' = 'file', env: NodeJS.ProcessEnv = process.env) {
  return path.resolve(env.UPLOAD_DIR || '.uploads', type === 'image' ? 'images' : 'files')
}

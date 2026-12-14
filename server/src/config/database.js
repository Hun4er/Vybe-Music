import mongoose from 'mongoose';
export function createDatabase(connection = mongoose) {
  return {
    async connect(uri) {
      if (!uri) return false;
      await connection.connect(uri, { serverSelectionTimeoutMS: 5000 });
      return true;
    },
    async ready() {
      if (connection.connection.readyState !== 1) return false;
      try {
        await connection.connection.db.admin().ping();
        return true;
      } catch {
        return false;
      }
    },
    async close() {
      await connection.disconnect();
    },
  };
}


// import mongoose from "mongoose";

// export async function connectDB() {
//   const uri = process.env.MONGODB_URI;

//   if (!uri) {
//     throw new Error("MONGODB_URI is missing");
//   }

//   await mongoose.connect(uri);

//   console.log("MongoDB connected successfully");
// }



import mongoose from "mongoose";

type MongooseCache = {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
};

declare global {
  var mongooseCache: MongooseCache | undefined;
}

const cached: MongooseCache =
  global.mongooseCache ??
  (global.mongooseCache = {
    conn: null,
    promise: null,
  });

export async function connectDB() {
  const uri = process.env.MONGODB_URI;

  if (!uri) {
    throw new Error("MONGODB_URI is missing");
  }

  if (mongoose.connection.readyState === 1) {
    cached.conn = mongoose;
    return mongoose;
  }

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(uri)
      .then(() => mongoose)
      .catch((error) => {
        cached.promise = null;
        cached.conn = null;
        throw error;
      });
  }

  return cached.promise;
}

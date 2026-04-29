import mongoose from "mongoose";
import "dotenv/config";
console.log("MONGO_URI", process.env.MONGO_URI);
export const connectDB = async () => {
    try {
        const connect = await mongoose.connect(process.env.MONGO_URI);
        console.log(connect.connection.host)
    } catch (error) {
        console.log(`error while connecting to DB ===> ${error}`)
        process.exit(1);
    }
}  
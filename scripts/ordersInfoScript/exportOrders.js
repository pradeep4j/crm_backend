import fs from "fs";
import "dotenv/config";
import mongoose from "mongoose";
import { Parser } from "json2csv";

// import your models
import Order from "../../models/Ticketing/Order.model.js" // adjust path
import Event from "../../models/Ticketing/Event.model.js"; // just to ensure model is registered
// import { connectDB } from "../../config/db.js";

export const connectDB = async () => {
    try {
        const connect = await mongoose.connect(process.env.MONGO_URI_TICKETING);
        console.log(connect.connection.host)
    } catch (error) {
        console.log(`error while connecting to DB ===> ${error}`)
        process.exit(1);
    }
}  

// 🔗 CONNECT TO DB

async function main() {
  await connectDB();
  console.log("✅ Connected to MongoDB");

  // 📥 STEP 1: Read order numbers from file
  const raw = fs.readFileSync("orders.txt", "utf-8");

  const orderNumbers = raw
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => line.replace(/['",]/g, "")); // remove quotes & commas

  console.log(`📦 Loaded ${orderNumbers.length} order numbers`);

  const orderIndexMap = orderNumbers.reduce((acc, order, index) => {
    acc[order] = index;
    return acc;
    }, {});

  // 🔍 STEP 2: Aggregation query
//   const data = await Order.aggregate([
//     {
//       $match: {
//         orderNumber: { $in: orderNumbers }
//       }
//     },
//     {
//       $lookup: {
//         from: "events", // collection name
//         localField: "event",
//         foreignField: "_id",
//         as: "eventDetails"
//       }
//     },
//     { $unwind: "$eventDetails" },
//     {
//         $project: {
//             _id: 0,
//             orderNumber: 1, // ✅ include this

//             eventName: "$eventDetails.basicInfo.name",

//             baseTicketPrice: "$pricing.subtotal",
//             serviceFee: "$pricing.serviceFee",
//             discount: "$pricing.discount",

//             city: {
//             $switch: {
//                 branches: [
//                 {
//                     case: {
//                     $regexMatch: {
//                         input: { $ifNull: ["$eventDetails.location.customVenue.address", ""] },
//                         regex: "2000"
//                     }
//                     },
//                     then: "Sydney"
//                 },
//                 {
//                     case: {
//                     $regexMatch: {
//                         input: { $ifNull: ["$eventDetails.location.customVenue.address", ""] },
//                         regex: "3006"
//                     }
//                     },
//                     then: "Melbourne"
//                 }
//                 ],
//                 default: "Unknown"
//             }
//             },

//             eventDate: {
//             $dateToString: {
//                 format: "%Y-%m-%d",
//                 date: "$eventDetails.basicInfo.date"
//             }
//             }
//         }
//     }
//   ]);

    const data = await Order.aggregate([
  {
    $match: {
      orderNumber: { $in: orderNumbers }
    }
  },

  // 👇 attach index based on your input order
  {
    $addFields: {
      orderIndex: {
        $indexOfArray: [orderNumbers, "$orderNumber"]
      }
    }
  },

  {
    $lookup: {
      from: "events",
      localField: "event",
      foreignField: "_id",
      as: "eventDetails"
    }
  },
  { $unwind: "$eventDetails" },

  {
    $project: {
      _id: 0,
      orderNumber: 1,
      eventName: "$eventDetails.basicInfo.name",
      baseTicketPrice: "$pricing.subtotal",
      serviceFee: "$pricing.serviceFee",
      discount: "$pricing.discount",

      city: {
        $switch: {
          branches: [
            {
              case: {
                $regexMatch: {
                  input: { $ifNull: ["$eventDetails.location.customVenue.address", ""] },
                  regex: "2000"
                }
              },
              then: "Sydney"
            },
            {
              case: {
                $regexMatch: {
                  input: { $ifNull: ["$eventDetails.location.customVenue.address", ""] },
                  regex: "3006"
                }
              },
              then: "Melbourne"
            }
          ],
          default: "Unknown"
        }
      },

      eventDate: {
        $dateToString: {
          format: "%Y-%m-%d",
          date: "$eventDetails.basicInfo.date"
        }
      },

      orderIndex: 1 // keep for sorting
    }
  },

  // 👇 sort using your original order
  {
    $sort: { orderIndex: 1 }
  }
]);

  console.log(`📊 Found ${data.length} matching orders`);

  // 📄 STEP 3: Convert to CSV
  const fields = [
    { label: "Order Number", value: "orderNumber" },          // 1st column
    { label: "Event Name", value: "eventName" },              // 2nd column
    { label: "Base Ticket Price", value: "baseTicketPrice" },
    { label: "TixMojo + Stripe Revenue", value: "serviceFee" },
    { label: "City", value: "city" },
    { label: "Event Date", value: "eventDate" },
    { label: "Discount", value: "discount" }
  ];

  const cleanedData = data.map(({ orderIndex, ...rest }) => rest);

  const parser = new Parser({ fields });
  const csv = parser.parse(cleanedData);

  // 📌 STEP 4: Append to CSV file
  const filePath = "orders_report.csv";

  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, csv + "\n");
  } else {
    fs.appendFileSync(filePath, csv + "\n");
  }

  console.log("✅ CSV updated: orders_report.csv");

  await mongoose.disconnect();
}

main().catch(err => {
  console.error("❌ Error:", err);
  mongoose.disconnect();
});
import mongoose from "mongoose";
import { Tag } from "../models/tag.model.js";

export const getTags = async (req, res) => {
  try {
    const { organizerId } = req.params;
    const { type } = req.query;

    // Validate ObjectId
    if (!mongoose.Types.ObjectId.isValid(organizerId)) {
      return res.status(400).json({ message: "Invalid organizerId" });
    }

    // Build query
    const query = { organizerId };

    if (type) {
      query.tagType = type; // 'primary' or 'secondary'
    }

    // Fetch tags
    const tags = await Tag.find(query)
      .sort({ createdAt: -1 })
      .lean();

    return res.json({
      success: true,
      count: tags.length,
      tags,
    });

  } catch (error) {
    console.error("Error fetching tags:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch tags",
    });
  }
};
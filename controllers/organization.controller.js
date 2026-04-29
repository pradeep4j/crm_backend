import Organization from "../models/organization.model.js";

export const createOrganization = async (req, res) => {
  try {
    const userId = req.user._id; // from auth middleware
    const { name } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Organization name is required",
      });
    }

    const existing = await Organization.findOne({
        owner: userId,
        name: name.trim(),
    });

    if (existing) {
        return res.status(400).json({
            success: false,
            message: "Organization with this name already exists",
        });
    }

    // 🚀 Create org
    const organization = await Organization.create({
      name: name.trim(),
      owner: userId,

      // Optional: add owner also as active member (recommended)
      members: [
        {
          userId,
          permissions: ["manage:team", "manage:billing", "write:contacts", "read:contacts"],
          status: "active",
        },
      ],
    });

    return res.status(201).json({
      success: true,
      message: "Organization created successfully",
      organization: {
        _id: organization._id,
        name: organization.name,
      },
    });

  } catch (error) {
    console.error("Create Organization Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to create organization",
    });
  }
};
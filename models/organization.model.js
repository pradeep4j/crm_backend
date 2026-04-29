import mongoose from "mongoose";

const { Schema, model, Types } = mongoose;

const VALID_PERMISSIONS = [
  "read:contacts",
  "write:contacts",
  "delete:contacts",
  "export:data",
  "manage:tags",
  "manage:team",
  "manage:billing"
];

const memberSchema = new Schema(
  {
    userId: {
      type: Types.ObjectId,
      ref: "User",
      required: true,
    },

    permissions: {
      type: [{
        type: String
      }],
      // Optional: Give new invites a safe, read-only baseline
      default: ["read:contacts"], 
    },

    status: {
      type: String,
      enum: ["active", "pending"],
      default: "pending",
    },

    invitedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const organizationSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    owner: {
      type: Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    members: {
      type: [memberSchema],
      default: [],
    },

    metadata: {
      businessName: { type: String, trim: true },
      industry: { type: String, trim: true },
      country: { type: String, trim: true },
    },
  },
  {
    timestamps: true,
  }
);


// 🔥 Indexes (VERY IMPORTANT for scaling)
organizationSchema.index({ owner: 1 });
organizationSchema.index({ "members.userId": 1 });


// 🚀 Static method: get all orgs for a user
organizationSchema.statics.getUserOrganizations = function (userId) {
  return this.find({
    $or: [
      { owner: userId },
      { "members.userId": userId },
    ],
  });
};


// 🚀 Method: check if user has access
organizationSchema.methods.hasAccess = function (userId) {
  if (this.owner.equals(userId)) return true;

  return this.members.some((m) =>
    m.userId.equals(userId) && m.status === "active"
  );
};


// 🚀 Method: get user role
organizationSchema.methods.getUserRole = function (userId) {
  if (this.owner.equals(userId)) return "admin";

  const member = this.members.find((m) =>
    m.userId.equals(userId) && m.status === "active"
  );

  return member ? member.role : null;
};


const Organization = model("Organization", organizationSchema);

export default Organization;
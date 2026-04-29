// models/WhatsAppConfig.js
import mongoose from 'mongoose';

const WhatsAppConfigSchema = new mongoose.Schema({
  tenantId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Tenant', 
    required: true,
    unique: true 
  },
  phoneNumberId: { 
    type: String, 
    required: true,
    unique: true // Crucial for webhook routing
  },
  accessToken: { 
    type: String, 
    required: true 
  },
  wabaId: { 
    type: String 
  },
  isActive: { 
    type: Boolean, 
    default: true 
  }
});

export default mongoose.model('WhatsAppConfig', WhatsAppConfigSchema);
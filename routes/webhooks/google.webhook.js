import axios from 'axios';
import FormResponse from '../../models/Forms/formResponses.model.js';
import Form from '../../models/formModel.js';
import { getValidAccessToken } from '../../services/google/googleForms.service.js';

export const handleGoogleFormsWebhook = async (req, res) => {
  // 1. Immediately acknowledge the webhook to Google
  // This closes the connection, so Google Pub/Sub moves on.
  res.status(200).send('Webhook received and processing in background');

  // 2. Wrap the background processing in its own try/catch
  try {
    const message = req.body?.message;
    
    // Validate payload
    if (!message || !message.attributes) {
      console.warn('Invalid Pub/Sub message received in background');
      return; 
    }

    const { eventType, formId: googleFormId } = message.attributes;

    if (eventType !== 'RESPONSES') {
      return; // Ignore schema updates silently
    }

    const localForm = await Form.findOne({ googleFormId });
    if (!localForm) {
      console.warn(`Webhook received for unknown Google Form ID: ${googleFormId}`);
      return;
    }

    const lastSavedResponse = await FormResponse.findOne({ formId: localForm._id })
        .sort({ 'metadata.submittedAt': -1 });

    let filter = '';
    if (lastSavedResponse?.metadata?.submittedAt) {
      // Google's API accepts ISO 8601 strings for timestamp filtering
      filter = `timestamp > ${lastSavedResponse.metadata.submittedAt.toISOString()}`;
    }

    const accessToken = await getValidAccessToken(localForm.createdBy); 
    
    const { data } = await axios.get(
      `https://forms.googleapis.com/v1/forms/${googleFormId}/responses`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        params: filter ? { filter } : {},
      }
    );

    const responses = data.responses || [];
    if (responses.length === 0) {
        return; // Fixed: Simply return to end background processing, do not use res.send() here
    }

    // 6. Map Google's response shape to your Mongoose schema using the DB Map
    const newFormResponses = responses.map((gResponse) => {
        const mappedData = {};
        
        if (gResponse.answers) {
            Object.values(gResponse.answers).forEach((answerObj) => {
              const googleQuestionId = answerObj.questionId;
              const answerValues = answerObj.textAnswers?.answers?.map(a => a.value) || [];
              
              // FAST O(1) LOOKUP: Translate the Google ID to your local Field ID
              // (Using .get() because Mongoose stores maps as a special Map type)
              const localFieldId = localForm.googleFieldMap?.get(googleQuestionId) || googleQuestionId;
              
              // Unpack single answers into strings, keep arrays for multiple choice
              mappedData[localFieldId] = answerValues.length === 1 ? answerValues[0] : answerValues;
            });
        }

        // Calculate time taken
        const startedAt = gResponse.createTime ? new Date(gResponse.createTime) : new Date(gResponse.lastSubmittedTime);
        const submittedAt = new Date(gResponse.lastSubmittedTime);
        const timeTakenSeconds = Math.floor((submittedAt - startedAt) / 1000);

        return {
            formId: localForm._id, // References your Form schema
            organizationId: localForm.organizationId,
            respondent: gResponse.respondentEmail || null,
            data: mappedData, // <--- Using the perfectly mapped object
            status: 'completed',
            metadata: {
              startedAt,
              submittedAt,
              timeTakenSeconds,
            },
            isArchived: false,
        };
    });

    await FormResponse.insertMany(newFormResponses);
    console.log(`Successfully processed ${newFormResponses.length} responses in background.`);

  } catch (error) {
    // 3. You MUST log errors here. Since we already told Google the request 
    // was a success (200 OK), Google will NOT retry this payload. 
    console.error('Background Webhook Processing Failed:', error?.response?.data || error.message);
  }
};
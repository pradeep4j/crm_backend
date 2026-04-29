// services/google/youtube.service.js
import axios from 'axios';

const YT_BASE = 'https://www.googleapis.com/youtube/v3';
const YT_ANALYTICS_BASE = 'https://youtubeanalytics.googleapis.com/v2';

function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

/* -------------------------------------------------------
   CHANNEL
------------------------------------------------------- */

/**
 * Get the authenticated user's YouTube channel(s).
 */
export async function getChannels(token) {
  const { data } = await axios.get(`${YT_BASE}/channels`, {
    headers: authHeader(token),
    params: {
      part: 'snippet,statistics,contentDetails',
      mine: true,
    },
  });
  return data.items || [];
}

/* -------------------------------------------------------
   VIDEOS
------------------------------------------------------- */

/**
 * List videos for a channel with optional pagination.
 * Returns { videos, nextPageToken }
 */
export async function getChannelVideos(token, channelId, pageToken = null, maxResults = 25) {
  // Step 1: Get upload playlist ID from channel
  const { data: channelData } = await axios.get(`${YT_BASE}/channels`, {
    headers: authHeader(token),
    params: {
      part: 'contentDetails',
      id: channelId,
    },
  });

  const uploadsPlaylistId =
    channelData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;

  if (!uploadsPlaylistId) throw new Error('Could not find uploads playlist');

  // Step 2: Get videos from upload playlist
  const params = {
    part: 'snippet,contentDetails',
    playlistId: uploadsPlaylistId,
    maxResults,
  };
  if (pageToken) params.pageToken = pageToken;

  const { data: playlistData } = await axios.get(`${YT_BASE}/playlistItems`, {
    headers: authHeader(token),
    params,
  });

  const videoIds = playlistData.items
    .map((item) => item.contentDetails.videoId)
    .join(',');

  // Step 3: Get full video statistics
  const { data: videoData } = await axios.get(`${YT_BASE}/videos`, {
    headers: authHeader(token),
    params: {
      part: 'snippet,statistics',
      id: videoIds,
    },
  });

  return {
    videos: videoData.items || [],
    nextPageToken: playlistData.nextPageToken || null,
  };
}

/* -------------------------------------------------------
   COMMENTS
------------------------------------------------------- */

/**
 * Get top-level comment threads for a video.
 * Returns { comments, nextPageToken }
 */
export async function getVideoComments(token, videoId, pageToken = null, maxResults = 50) {
  const params = {
    part: 'snippet',
    videoId,
    maxResults,
    order: 'relevance',
  };
  if (pageToken) params.pageToken = pageToken;

  const { data } = await axios.get(`${YT_BASE}/commentThreads`, {
    headers: authHeader(token),
    params,
  });

  return {
    comments: data.items || [],
    nextPageToken: data.nextPageToken || null,
  };
}

/* -------------------------------------------------------
   ANALYTICS
------------------------------------------------------- */

/**
 * Get channel-level analytics for a date range.
 * Metrics: views, watchTime, likes, comments, subscribersGained
 */
export async function getChannelAnalytics(token, startDate, endDate, dimensions = 'day') {
  const { data } = await axios.get(`${YT_ANALYTICS_BASE}/reports`, {
    headers: authHeader(token),
    params: {
      ids: 'channel==MINE',
      metrics: [
        'views',
        'estimatedMinutesWatched',
        'averageViewDuration',
        'likes',
        'dislikes',
        'comments',
        'subscribersGained',
        'subscribersLost',
      ].join(','),
      dimensions,
      startDate,
      endDate,
      sort: dimensions === 'day' ? 'day' : '-views',
    },
  });

  return {
    columnHeaders: data.columnHeaders || [],
    rows: data.rows || [],
  };
}

/**
 * Get per-video analytics for a date range.
 * Returns top videos ranked by views.
 */
export async function getVideoAnalytics(token, startDate, endDate, maxResults = 10) {
  const { data } = await axios.get(`${YT_ANALYTICS_BASE}/reports`, {
    headers: authHeader(token),
    params: {
      ids: 'channel==MINE',
      metrics: 'views,estimatedMinutesWatched,likes,comments',
      dimensions: 'video',
      startDate,
      endDate,
      sort: '-views',
      maxResults,
    },
  });

  return {
    columnHeaders: data.columnHeaders || [],
    rows: data.rows || [],
  };
}
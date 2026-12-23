//Filename: useYouTubeData.jsx
//Author: Kyle McColgan
//Date: 22 December 2026
//Description: This file contains the YouTube API integration for the OBS HUD project.

import { useEffect, useState } from 'react';

//YouTube Data API.
const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3';
const ENDPOINTS  = {
  search: 'search',
  videos: 'videos',
  chat: 'liveChat/messages',
}

//Polling Intervals.
const DISCOVERY_INTERVAL_MS = 15 * 60 * 1000;
const VIEWER_POLL_INTERVAL_MS = 60 * 1000;
const CHAT_RETRY_INTERVAL_MS = 15 * 1000;

//Display Limits.
const MAX_CHAT_MESSAGES = 3;
const MAX_SEEN_MESSAGE_IDS = 500;
const CHAT_MAX_RESULTS = 200;
const MAX_MESSAGE_LENGTH = 100;

//Terminal Chat Errors.
const TERMINAL_CHAT_ERRORS = new Set([
  'liveChatEnded',
  'liveChatDisabled',
  'liveChatNotFound',
  'quotaExceeded',
  'dailyLimitExceeded',
]);

function getYouTubeConfig()
{
  //Read API credentials from the Browser Souce URL.
  const params = new URLSearchParams(window.location.search);

  return {
    apiKey: params.get('key')?.trim() ?? '',
    channelId: params.get('channelId')?.trim() ?? '',
  };
}

async function fetchYouTube(endpoint, params, apiKey, signal)
{
  //Read API credentials from the Browser Souce URL.
  const url = new URL(`${YOUTUBE_API}/${endpoint}`);

  for (const [key, value] of Object.entries(params))
  {
    if (value != null)
    {
      url.searchParams.set(key, value);
    }
  }

  url.searchParams.set('key', apiKey);
  const response = await fetch(url, { signal });
  const data = await response.json().catch(() => ({}));

  if (!response.ok)
  {
    const error = new Error(data.error?.message || `YouTube API error: ${response.status}`);
    error.code = data.error?.errors?.[0]?.reason
      ?? data.error?.status
      ?? response.status;
    throw error;
  }

  return data;
}

function truncateMessage(text)
{
  const normalized = text?.trim() ?? '';

  if (normalized.length <= MAX_MESSAGE_LENGTH)
  {
    return normalized;
  }

  //Reserve one character for the ellipsis...
  const limit = MAX_MESSAGE_LENGTH - 1;
  const boundary = normalized.lastIndexOf(' ', limit);
  const end = boundary > 0 ? boundary : limit;

  return `${normalized.slice(0, end).trimEnd()}…`;
}

function rememberMessageId(seenIds, id)
{
  if (seenIds.has(id))
  {
    return false;
  }

  seenIds.add(id);

  //Maintain a bounded deduplication cache.
  if (seenIds.size > MAX_SEEN_MESSAGE_IDS)
  {
    const oldestId = seenIds.values().next().value;
    seenIds.delete(oldestId);
  }

  return true;
}

export function useYouTubeData()
{
  const [streamStatus, setStreamStatus] = useState('connecting');
  const [viewerCount, setViewerCount] = useState(null);

  const [chatMessages, setChatMessages] = useState([]);
  const [chatEnabled, setChatEnabled] = useState(false);
  const [chatStatus, setChatStatus] = useState('waiting');
  const [error, setError] = useState(null);
  const { apiKey, channelId } = getYouTubeConfig();

  useEffect(() =>
  {
    //If variables are truly missing, stop execution.
    if ((!apiKey) || (!channelId))
    {
      setStreamStatus('config');
      setViewerCount(null);
      setChatMessages([]);
      setChatEnabled(false);
      setChatStatus('disabled');
      setError('Missing YouTube API configuration.');
      return;
    }

    let disposed = false;

    let discoveryTimer = null;
    let viewerTimer = null;
    let chatTimer = null;

    let activeVideoId = null;
    let activeChatId = null;
    let pageToken = null;
    let broadcastRequestInFlight = false;

    const seenMessageIds = new Set();
    const controller = new AbortController();
    const request = (endpoint, params) =>
      fetchYouTube(endpoint, params, apiKey, controller.signal);

    //Reset Chat State.
    function clearChat()
    {
      clearTimeout(chatTimer);
      activeChatId = null;
      pageToken = null;
      seenMessageIds.clear();
      setChatMessages([]);
      setChatEnabled(false);
      setChatStatus('waiting');
    }

    //Schedule Broadcast Discovery.
    function scheduleDiscovery()
    {
      if (disposed)
      {
        return;
      }

      clearTimeout(discoveryTimer);

      discoveryTimer = setTimeout(discoveryBroadcast, DISCOVERY_INTERVAL_MS);
    }

    //1. Discover the Active Broadcast.
    async function discoveryBroadcast()
    {
      if (disposed)
      {
        return;
      }

      try
      {
        const data = await request(ENDPOINTS.search, {
          part: 'snippet',
          channelId,
          eventType: 'live',
          type: 'video',
          order: 'date',
          maxResults: '1',
        });

        if (disposed)
        {
          return;
        }

        const videoId = data.items?.[0]?.id?.videoId;

        if (!videoId)
        {
          activeVideoId = null;
          clearTimeout(viewerTimer);
          setStreamStatus('offline');
          setViewerCount(null);
          setError(null);
          clearChat();
          scheduleDiscovery();
          return;
        }

        if (videoId !== activeVideoId)
        {
          clearTimeout(viewerTimer);
          clearChat();
        }

        activeVideoId = videoId;
        await refreshBroadcast();
      }
      catch (err)
      {
        if ((disposed) || (err.name === 'AbortError'))
        {
          return;
        }

        console.error('Broadcast discovery failed:', err);
        setStreamStatus('error');
        setError(err.message);
        scheduleDiscovery();
      }
    }

    //2. Retrieve Broadcast Statistics.
    async function refreshBroadcast()
    {
      if ((disposed) || (!activeVideoId) || (broadcastRequestInFlight))
      {
        return;
      }

      broadcastRequestInFlight = true;
      const videoId = activeVideoId;

      //Ensure only one viewer refresh is scheduled.
      clearTimeout(viewerTimer);

      try
      {
        const data = await request(ENDPOINTS.videos, {
          part: 'liveStreamingDetails',
          id: videoId,
        });

        if ((disposed) || (videoId !== activeVideoId))
        {
          return;
        }

        const video = data.items?.[0];
        const details = video?.liveStreamingDetails;

        if ((!video) || (!details) || (details.actualEndTime))
        {
          activeVideoId = null;
          setStreamStatus('offline');
          setViewerCount(null);
          setError(null);
          clearChat();
          scheduleDiscovery();
          return;
        }

        setStreamStatus('live');
        setError(null);
        const viewers = details.concurrentViewers;
        setViewerCount(viewers != null && Number.isFinite(Number(viewers)) ? Number(viewers) : null);

        //Discover the active live chat.
        const chatId = details.activeLiveChatId ?? null;

        if (chatId !== activeChatId)
        {
          clearChat();

          if (chatId)
          {
            activeChatId = chatId;
            setChatEnabled(true);
            setChatStatus('connecting');
            pollChat(chatId);
          }
          else
          {
            setChatStatus('disabled');
          }
        }
      }
      catch (err)
      {
        if ((disposed) || (err.name === "AbortError"))
        {
          return;
        }

        console.error('Broadcast telemetry failed:', err);
        setError(err.message);
      }
      finally
      {
        broadcastRequestInFlight = false;

        //Maintain a single polling loop.
        if ((!disposed) && (activeVideoId === videoId))
        {
          viewerTimer = setTimeout(refreshBroadcast, VIEWER_POLL_INTERVAL_MS);
        }
      }
    }

    //3. Retrieve Live Chat Messages.
    async function pollChat(chatId, token = pageToken)
    {
      if ((disposed) || (chatId !== activeChatId))
      {
        return;
      }

      try
      {
        const data = await request(ENDPOINTS.chat, {
          part: 'id,snippet,authorDetails',
          liveChatId: chatId,
          maxResults: String(CHAT_MAX_RESULTS),
          pageToken: token,
        });

        if ((disposed) || (chatId !== activeChatId))
        {
          return;
        }

        const incomingMessages = (data.items ?? [])
          .filter(item =>
            item.snippet?.type === 'textMessageEvent' &&
            item.snippet?.textMessageDetails?.messageText
          )
          .map(item => ({
            id: item.id,
            author: item.authorDetails?.displayName?.trim() || 'UNKNOWN',
            message: truncateMessage(item.snippet.textMessageDetails.messageText),
            publishedAt: item.snippet.publishedAt,
          }))
          .filter(message =>
            rememberMessageId(seenMessageIds, message.id)
          );

        if (incomingMessages.length > 0)
        {
          setChatMessages(previous =>
            [...previous, ...incomingMessages].slice(-MAX_CHAT_MESSAGES));
        }

        pageToken = data.nextPageToken ?? pageToken;
        setChatEnabled(true);
        setChatStatus('active');

        //Respect YouTube's requested polling interval.
        const pollingInterval = Number.isFinite(data.pollingIntervalMillis)
          ? data.pollingIntervalMillis
          : 5000;
        chatTimer = setTimeout(() => pollChat(chatId, pageToken), pollingInterval);
      }
      catch (err)
      {
        if ((disposed) || (err.name === "AbortError"))
        {
          return;
        }

        console.error('Live chat retrieval failed:', err);

        if (TERMINAL_CHAT_ERRORS.has(err.code))
        {
          setChatEnabled(false);
          setChatStatus('disabled');
          return;
        }
        setChatStatus('error');
        chatTimer = setTimeout(() => pollChat(chatId, pageToken), CHAT_RETRY_INTERVAL_MS);
      }
    }

    //Initial discovery.
    discoveryBroadcast();

    return () =>
    {
        disposed = true;

        clearTimeout(discoveryTimer);
        clearTimeout(viewerTimer);
        clearTimeout(chatTimer);

        controller.abort();
    };
  }, [apiKey, channelId]);

  return { streamStatus, viewerCount, chatMessages, chatEnabled, chatStatus, error, };
};

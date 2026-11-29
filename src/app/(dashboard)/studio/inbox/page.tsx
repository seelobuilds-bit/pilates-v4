"use client"

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { 
  Search,
  Mail,
  MessageSquare,
  Send,
  User,
  Plus,
  RefreshCw,
  Check,
  X,
  ChevronLeft,
  Edit3,
  AlertCircle,
  Loader2,
  Instagram
} from "lucide-react"
import {
  InboxFollowUpBar,
  InboxFollowUpFilterChips,
  InboxFollowUpTags,
  InboxOutsideReplyNoteCard,
  describeInboxWaiting,
  useInboxPulse,
  useMinuteClock,
  type InboxFollowUpInfo,
  type InboxFollowUpSettings,
  type InboxOutsideReplyNote,
} from "@/components/inbox/inbox-follow-up"
import {
  INBOX_FOLLOW_UP_FILTERS,
  countInboxFollowUpFilters,
  matchesInboxFollowUpFilter,
  type InboxFollowUpFilter,
} from "@/lib/inbox-follow-up-logic"
import { getBrowserLocalStorage, readStorageValue, writeStorageValue } from "@/lib/browser-storage"
import { LinkifiedText, shortLinksText } from "@/components/ui/linkified-text"
import { InboxWaitingBoardPanel } from "@/components/inbox/inbox-waiting-board"
import type { InboxWaitingBoardItem } from "@/lib/inbox-waiting-board"
import { formatLocalDate, formatLocalDateTime } from "@/lib/date-locale"

const FOLLOW_UP_FILTER_STORAGE_KEY = "current:studio-inbox:follow-up-filter"

interface Message {
  id: string
  channel: "CHAT" | "EMAIL" | "SMS"
  direction: "INBOUND" | "OUTBOUND"
  status: string
  subject?: string | null
  body: string
  fromAddress: string
  toAddress: string
  fromName?: string | null
  sentAt?: string | null
  createdAt: string
  automaticLabel?: string | null
}

interface Client {
  id: string
  firstName: string
  lastName: string
  email: string
  phone?: string | null
}

interface Conversation {
  clientId: string
  client: Client | null
  lastMessage: Message
  messageCount: number
  unreadCount: number
  starred?: boolean
  isDraft?: boolean
  messages?: Message[]
  followUp?: InboxFollowUpInfo
}

export default function InboxPage() {
  const searchParams = useSearchParams()
  
  // Get URL params for pre-populating
  const urlClientId = searchParams.get('clientId')
  const urlClientName = searchParams.get('clientName')
  const urlClientEmail = searchParams.get('clientEmail')
  const urlClientPhone = searchParams.get('clientPhone')
  
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [selectedConversation, setSelectedConversation] = useState<Conversation | null>(null)
  const [conversationMessages, setConversationMessages] = useState<Message[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [filterType, setFilterType] = useState<"all" | "chat" | "email" | "sms">("all")
  const [composeType, setComposeType] = useState<"chat" | "email" | "sms">("chat")
  const [sending, setSending] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const messageRequestRef = useRef(0)
  // Inbox follow-up tools (Features & rules > Staff tools); null keeps the inbox as it was.
  const [followUpSettings, setFollowUpSettings] = useState<InboxFollowUpSettings | null>(null)
  const [followUpFilter, setFollowUpFilter] = useState<InboxFollowUpFilter>("all")
  const [threadNotes, setThreadNotes] = useState<InboxOutsideReplyNote[]>([])
  const followUpNow = useMinuteClock(Boolean(followUpSettings))
  // "Short links in the inbox" switch: web addresses show as short clickable labels.
  const [shortLinks, setShortLinks] = useState(false)
  // "Waiting for a reply board" switch; the board loads itself and reports whether it is on.
  const [waitingBoardRefreshKey, setWaitingBoardRefreshKey] = useState(0)
  const refreshWaitingBoard = useCallback(() => setWaitingBoardRefreshKey((key) => key + 1), [])
  
  // Client search state for compose
  const [clientSearch, setClientSearch] = useState("")
  const [clients, setClients] = useState<Client[]>([])
  const [showClientDropdown, setShowClientDropdown] = useState(false)
  const [selectedClient, setSelectedClient] = useState<Client | null>(null)
  
  // Main inbox tab state
  const [inboxTab, setInboxTab] = useState<"messages" | "social">("messages")
  
  // Social inbox state
  const [socialAccounts, setSocialAccounts] = useState<Array<{
    id: string
    platform: "INSTAGRAM" | "TIKTOK"
    username: string
  }>>([])
  const [socialConversations, setSocialConversations] = useState<Array<{
    conversationKey: string
    platformUserId: string
    platformUsername: string | null
    profilePicture: string | null
    lastMessage: {
      content: string
      createdAt: string
      direction: string
    }
    unreadCount: number
    account: { id: string; platform: string; username: string } | undefined
  }>>([])
  const [selectedSocialConv, setSelectedSocialConv] = useState<typeof socialConversations[0] | null>(null)
  const [socialMessages, setSocialMessages] = useState<Array<{
    id: string
    content: string
    direction: string
    createdAt: string
    isRead: boolean
  }>>([])
  const [newSocialMessage, setNewSocialMessage] = useState("")
  
  // Social compose state
  const [socialComposing, setSocialComposing] = useState(false)
  const [socialComposeUsername, setSocialComposeUsername] = useState("")
  const [socialComposeMessage, setSocialComposeMessage] = useState("")
  const [socialComposePlatform, setSocialComposePlatform] = useState<"INSTAGRAM" | "TIKTOK">("INSTAGRAM")
  const [socialComposeAccountId, setSocialComposeAccountId] = useState("")
  const [socialPlatformFilter, setSocialPlatformFilter] = useState<"all" | "INSTAGRAM" | "TIKTOK">("all")
  const [socialSearchQuery, setSocialSearchQuery] = useState("")
  const deferredSearchQuery = useDeferredValue(searchQuery)
  const deferredClientSearch = useDeferredValue(clientSearch)
  const deferredSocialSearchQuery = useDeferredValue(socialSearchQuery)

  // Fetch conversations
  const fetchConversations = useCallback(async (): Promise<Conversation[] | null> => {
    try {
      const res = await fetch('/api/studio/messages', { cache: "no-store" })
      if (res.ok) {
        const data = await res.json()
        const next: Conversation[] = data.conversations || []
        setConversations(next)
        setFollowUpSettings(data.followUp?.enabled ? data.followUp : null)
        setShortLinks(data.display?.shortLinks === true)
        return next
      }
    } catch (err) {
      console.error("Failed to fetch conversations:", err)
    } finally {
      setLoading(false)
    }
    return null
  }, [])

  // Fetch messages for a specific conversation
  const fetchMessages = async (clientId: string, options: { silent?: boolean } = {}) => {
    const requestId = messageRequestRef.current + 1
    messageRequestRef.current = requestId
    if (!options.silent) setLoadingMessages(true)
    try {
      const res = await fetch(`/api/studio/messages?clientId=${encodeURIComponent(clientId)}`, { cache: "no-store" })
      if (res.ok) {
        const data = await res.json()
        if (requestId !== messageRequestRef.current) return
        setConversationMessages(data.messages || [])
        setThreadNotes(Array.isArray(data.notes) ? data.notes : [])
        setConversations((current) =>
          current.map((conversation) =>
            conversation.clientId === clientId ? { ...conversation, unreadCount: 0 } : conversation
          )
        )
        setSelectedConversation((current) =>
          current?.clientId === clientId ? { ...current, unreadCount: 0 } : current
        )
      }
    } catch (err) {
      console.error("Failed to fetch messages:", err)
    } finally {
      if (requestId === messageRequestRef.current) {
        setLoadingMessages(false)
      }
    }
  }

  // Fetch clients for autocomplete
  const fetchClients = useCallback(async () => {
    try {
      const res = await fetch('/api/studio/clients')
      if (res.ok) {
        const data = await res.json()
        setClients(data)
      }
    } catch (err) {
      console.error("Failed to fetch clients:", err)
    }
  }, [])

  // Initial load
  useEffect(() => {
    fetchConversations()
    fetchClients()
  }, [fetchConversations, fetchClients])

  // Fetch social conversations when tab changes
  const fetchSocialConversations = useCallback(async () => {
    try {
      const res = await fetch('/api/social-media/messages')
      if (res.ok) {
        const data = await res.json()
        setSocialAccounts(data.accounts || [])
        setSocialConversations(data.conversations || [])
      }
    } catch (err) {
      console.error("Failed to fetch social conversations:", err)
    }
  }, [])

  const fetchSocialMessages = async (accountId: string, platformUserId: string) => {
    try {
      const res = await fetch(`/api/social-media/messages?accountId=${accountId}&platformUserId=${platformUserId}`)
      if (res.ok) {
        const data = await res.json()
        setSocialMessages(data.messages || [])
        // Mark as read
        await fetch('/api/social-media/messages', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accountId, platformUserId })
        })
      }
    } catch (err) {
      console.error("Failed to fetch social messages:", err)
    }
  }

  const handleSendSocialMessage = async () => {
    if (!selectedSocialConv || !newSocialMessage.trim()) return
    
    setSending(true)
    try {
      const res = await fetch('/api/social-media/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: selectedSocialConv.account?.id,
          platformUserId: selectedSocialConv.platformUserId,
          platformUsername: selectedSocialConv.platformUsername,
          content: newSocialMessage
        })
      })
      if (res.ok) {
        setNewSocialMessage("")
        if (selectedSocialConv.account?.id) {
          await fetchSocialMessages(selectedSocialConv.account.id, selectedSocialConv.platformUserId)
        }
      }
    } catch (err) {
      console.error("Failed to send social message:", err)
    } finally {
      setSending(false)
    }
  }

  const handleStartSocialCompose = () => {
    setSocialComposing(true)
    setSelectedSocialConv(null)
    setSocialComposeUsername("")
    setSocialComposeMessage("")
    // Set default account if available
    const defaultAccount = socialAccounts.find(a => a.platform === socialComposePlatform) || socialAccounts[0]
    if (defaultAccount) {
      setSocialComposeAccountId(defaultAccount.id)
      setSocialComposePlatform(defaultAccount.platform)
    }
  }

  const handleSendNewSocialMessage = async () => {
    if (!socialComposeAccountId || !socialComposeUsername.trim() || !socialComposeMessage.trim()) return
    
    setSending(true)
    try {
      // Generate a platform user ID from username
      const platformUserId = `new_${socialComposeUsername.replace('@', '')}_${Date.now()}`
      
      const res = await fetch('/api/social-media/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: socialComposeAccountId,
          platformUserId,
          platformUsername: socialComposeUsername.replace('@', ''),
          content: socialComposeMessage
        })
      })
      if (res.ok) {
        // Refresh conversations and select the new one
        await fetchSocialConversations()
        setSocialComposing(false)
        setSocialComposeUsername("")
        setSocialComposeMessage("")
      }
    } catch (err) {
      console.error("Failed to send new social message:", err)
    } finally {
      setSending(false)
    }
  }

  // Filter social conversations by platform and search
  const filteredSocialConversations = useMemo(() => socialConversations.filter(conv => {
    const matchesPlatform = socialPlatformFilter === "all" || conv.account?.platform === socialPlatformFilter
    const search = deferredSocialSearchQuery.toLowerCase()
    const matchesSearch = !search ||
      conv.platformUsername?.toLowerCase().includes(search) ||
      conv.lastMessage?.content?.toLowerCase().includes(search)
    return matchesPlatform && matchesSearch
  }), [deferredSocialSearchQuery, socialConversations, socialPlatformFilter])

  useEffect(() => {
    if (inboxTab === "social") {
      fetchSocialConversations()
    }
  }, [inboxTab, fetchSocialConversations])

  // Handle URL params for pre-populated client
  useEffect(() => {
    if (urlClientId && urlClientName && urlClientEmail) {
      // Check if conversation exists
      const existingConv = conversations.find(c => c.clientId === urlClientId)
      if (existingConv) {
        setSelectedConversation(existingConv)
        fetchMessages(urlClientId)
      } else {
        // Try to find client in loaded clients list
        const existingClient = clients.find(c => c.id === urlClientId)
        
        // Create draft conversation with client from URL params or existing client
        const draftClient: Client = existingClient || {
          id: urlClientId,
          firstName: urlClientName.split(' ')[0] || '',
          lastName: urlClientName.split(' ').slice(1).join(' ') || '',
          email: urlClientEmail,
          phone: urlClientPhone
        }
        setSelectedClient(draftClient)
        setClientSearch(`${draftClient.firstName} ${draftClient.lastName}`)
        setSelectedConversation({
          clientId: urlClientId,
          client: draftClient,
          lastMessage: {} as Message,
          messageCount: 0,
          unreadCount: 0,
          isDraft: true,
          messages: []
        })
      }
    }
  }, [urlClientId, urlClientName, urlClientEmail, urlClientPhone, clients, conversations])

  // Filter clients based on search
  const filteredClients = useMemo(() => clients.filter(client => {
    const fullName = `${client.firstName} ${client.lastName}`.toLowerCase()
    const search = deferredClientSearch.toLowerCase()
    return fullName.includes(search) || client.email.toLowerCase().includes(search)
  }), [clients, deferredClientSearch])

  // Filter conversations
  const filteredConversations = useMemo(() => conversations.filter(conv => {
    if (!conv.client) return false
    const search = deferredSearchQuery.toLowerCase()
    const matchesSearch = 
      `${conv.client.firstName} ${conv.client.lastName}`.toLowerCase().includes(search) ||
      conv.client.email.toLowerCase().includes(search)
    
    if (
      followUpSettings &&
      conv.followUp &&
      !matchesInboxFollowUpFilter(conv.followUp, followUpFilter, followUpSettings.viewerUserId)
    ) {
      return false
    }
    if (filterType === "all") return matchesSearch
    return matchesSearch && conv.lastMessage.channel.toLowerCase() === filterType
  }), [conversations, deferredSearchQuery, filterType, followUpFilter, followUpSettings])

  const followUpCounts = useMemo(
    () =>
      countInboxFollowUpFilters(
        conversations.flatMap((conv) => (conv.client && conv.followUp ? [conv.followUp] : [])),
        followUpSettings?.viewerUserId ?? null
      ),
    [conversations, followUpSettings]
  )

  // Remember the chosen follow-up filter on this device.
  useEffect(() => {
    const saved = readStorageValue(getBrowserLocalStorage(), FOLLOW_UP_FILTER_STORAGE_KEY)
    if (saved && (INBOX_FOLLOW_UP_FILTERS as readonly string[]).includes(saved)) {
      setFollowUpFilter(saved as InboxFollowUpFilter)
    }
  }, [])

  const handleFollowUpFilterChange = (filter: InboxFollowUpFilter) => {
    setFollowUpFilter(filter)
    writeStorageValue(getBrowserLocalStorage(), FOLLOW_UP_FILTER_STORAGE_KEY, filter)
  }

  const selectedFollowUp =
    selectedConversation && !selectedConversation.isDraft
      ? conversations.find((conv) => conv.clientId === selectedConversation.clientId)?.followUp ?? null
      : null

  // New messages, replies and other staff changes appear without pressing Refresh. The open
  // conversation reloads only when its own messages, replies or notes changed.
  const resetInboxPulse = useInboxPulse(Boolean(followUpSettings), async () => {
    const openClientId = selectedConversation && !selectedConversation.isDraft ? selectedConversation.clientId : null
    const before = openClientId ? threadSignature(conversations.find((conv) => conv.clientId === openClientId)) : null
    const next = await fetchConversations()
    refreshWaitingBoard()
    if (!openClientId || !next) return
    if (threadSignature(next.find((conv) => conv.clientId === openClientId)) !== before) {
      void fetchMessages(openClientId, { silent: true })
    }
  })

  const handleFollowUpChanged = async () => {
    resetInboxPulse()
    await fetchConversations()
    refreshWaitingBoard()
    if (selectedConversation?.clientId && !selectedConversation.isDraft) {
      await fetchMessages(selectedConversation.clientId, { silent: true })
    }
  }

  const handleRefresh = async () => {
    setRefreshing(true)
    await fetchConversations()
    refreshWaitingBoard()
    setRefreshing(false)
  }

  const handleCompose = () => {
    setSelectedConversation({
      clientId: "",
      client: null,
      lastMessage: {} as Message,
      messageCount: 0,
      unreadCount: 0,
      isDraft: true,
      messages: []
    })
    setSelectedClient(null)
    setClientSearch("")
    setConversationMessages([])
    setThreadNotes([])
  }

  const handleSelectClient = (client: Client) => {
    setSelectedClient(client)
    setClientSearch(`${client.firstName} ${client.lastName}`)
    setShowClientDropdown(false)
    
    // Check if conversation already exists
    const existingConv = conversations.find(c => c.clientId === client.id)
    if (existingConv) {
      setSelectedConversation(existingConv)
      fetchMessages(client.id)
    } else {
      setSelectedConversation({
        clientId: client.id,
        client: client,
        lastMessage: {} as Message,
        messageCount: 0,
        unreadCount: 0,
        isDraft: true,
        messages: []
      })
    }
  }

  const handleCancelDraft = () => {
    setSelectedConversation(null)
    setSelectedClient(null)
    setClientSearch("")
  }

  const handleSelectConversation = (conv: Conversation) => {
    setSelectedConversation({ ...conv, unreadCount: 0 })
    setConversations((current) =>
      current.map((conversation) =>
        conversation.clientId === conv.clientId ? { ...conversation, unreadCount: 0 } : conversation
      )
    )
    if (conv.client) {
      setSelectedClient(conv.client)
      setClientSearch(`${conv.client.firstName} ${conv.client.lastName}`)
    }
    if (conv.clientId) {
      fetchMessages(conv.clientId)
    }
  }

  // One click on the waiting board opens that conversation.
  const handleOpenWaitingItem = (item: InboxWaitingBoardItem) => {
    const existing = conversations.find((conv) => conv.clientId === item.clientId)
    if (existing) {
      handleSelectConversation(existing)
      return
    }
    const [firstName, ...rest] = item.clientName.split(" ")
    handleSelectConversation({
      clientId: item.clientId,
      client: { id: item.clientId, firstName: firstName || "", lastName: rest.join(" "), email: item.clientEmail },
      lastMessage: {
        id: "",
        channel: item.preview?.channel ?? "CHAT",
        direction: "INBOUND",
        status: "",
        subject: item.preview?.subject ?? null,
        body: item.preview?.body ?? "",
        fromAddress: "",
        toAddress: "",
        createdAt: item.preview?.createdAt ?? item.waitingSince,
      },
      messageCount: 0,
      unreadCount: 0,
    })
  }

  const handleSendMessage = async (payload: { message: string; subject?: string }) => {
    if (!selectedClient || !payload.message.trim()) return false
    
    setSending(true)
    setError(null)
    
    try {
      const res = await fetch('/api/studio/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: selectedClient.id,
          channel: composeType.toUpperCase(),
          subject: composeType === "email" ? payload.subject : undefined,
          message: payload.message
        })
      })
      
      if (res.ok) {
        // Refresh conversations and messages
        await fetchConversations()
        refreshWaitingBoard()
        await fetchMessages(selectedClient.id)
        
        // Update selected conversation to not be draft
        if (selectedConversation?.isDraft) {
          const updatedConv = conversations.find(c => c.clientId === selectedClient.id)
          if (updatedConv) {
            setSelectedConversation(updatedConv)
          }
        }
        return true
      } else {
        const data = await res.json()
        setError(data.error || "Failed to send message")
        return false
      }
    } catch (err) {
      console.error("Failed to send message:", err)
      setError("Failed to send message")
      return false
    } finally {
      setSending(false)
    }
  }

  const totalUnread = conversations.reduce((sum, c) => sum + c.unreadCount, 0)

  if (loading) {
    return (
      <div className="flex min-h-[calc(100dvh-3.5rem)] items-center justify-center bg-gray-50 lg:min-h-dvh">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  const socialUnread = socialConversations.reduce((sum, c) => sum + c.unreadCount, 0)

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] min-w-0 flex-col overflow-hidden bg-gray-50 lg:h-dvh lg:min-h-dvh">
      {/* Inbox Type Tabs */}
      <div className="shrink-0 border-b bg-white px-4 py-3">
        <Tabs value={inboxTab} onValueChange={(v) => setInboxTab(v as typeof inboxTab)}>
          <TabsList className="app-scrollbar w-fit max-w-full justify-start overflow-x-auto bg-gray-100/50">
            <TabsTrigger value="messages" className="data-[state=active]:bg-white">
              <Mail className="h-4 w-4 mr-2" />
              Inbox
              {totalUnread > 0 && (
                <Badge className="ml-2 bg-violet-100 text-violet-700 hover:bg-violet-100">{totalUnread}</Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="social" className="data-[state=active]:bg-white">
              <Instagram className="h-4 w-4 mr-2" />
              Social
              {socialUnread > 0 && (
                <Badge className="ml-2 bg-pink-100 text-pink-700 hover:bg-pink-100">{socialUnread}</Badge>
              )}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* Waiting for a reply board (its own switch, needs the follow-up tools). */}
      {inboxTab === "messages" && followUpSettings ? (
        <div className={selectedConversation ? "hidden md:block" : undefined}>
          <InboxWaitingBoardPanel
            refreshKey={waitingBoardRefreshKey}
            now={followUpNow}
            selectedClientId={selectedConversation && !selectedConversation.isDraft ? selectedConversation.clientId : null}
            onOpen={handleOpenWaitingItem}
          />
        </div>
      ) : null}

      {/* Main Content */}
      {inboxTab === "messages" ? (
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      {/* Conversations List */}
      <div className={`${selectedConversation ? "hidden md:flex" : "flex"} min-h-0 w-full shrink-0 flex-col border-r border-gray-200 bg-white md:w-[22rem] lg:w-96`}>
        {/* Header */}
        <div className="p-4 border-b border-gray-200">
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-xl font-bold text-gray-900">Messages</h1>
              {followUpSettings ? (
                <p className="text-sm text-gray-500">
                  {followUpCounts.needs_reply > 0
                    ? `${followUpCounts.needs_reply} waiting for a reply`
                    : "Nobody is waiting for a reply"}
                  {totalUnread > 0 ? ` · ${totalUnread} unread` : ""}
                </p>
              ) : totalUnread > 0 && (
                <p className="text-sm text-gray-500">{totalUnread} unread</p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button 
                variant="ghost" 
                size="sm" 
                onClick={handleRefresh}
                disabled={refreshing}
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              </Button>
              <Button 
                size="sm" 
                className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                onClick={handleCompose}
              >
                <Plus className="h-4 w-4 mr-1" />
                Compose
              </Button>
            </div>
          </div>
          
          {/* Search & Filter */}
          <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
            <div className="relative w-full flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input
                placeholder="Search conversations..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
            </div>
            <Select value={filterType} onValueChange={(v) => setFilterType(v as typeof filterType)}>
              <SelectTrigger className="w-full sm:w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="chat">Chat</SelectItem>
                <SelectItem value="email">Email</SelectItem>
                <SelectItem value="sms">SMS</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {followUpSettings ? (
            <InboxFollowUpFilterChips
              counts={followUpCounts}
              value={followUpFilter}
              onChange={handleFollowUpFilterChange}
            />
          ) : null}
        </div>

        {/* Conversation List */}
        <div className="flex-1 overflow-y-auto">
          {filteredConversations.length === 0 ? (
            <div className="text-center py-12 text-gray-500">
              <Mail className="h-12 w-12 mx-auto mb-3 opacity-50" />
              {followUpSettings && followUpFilter !== "all" && conversations.length > 0 ? (
                <>
                  <p>{followUpFilter === "needs_reply" ? "Nobody is waiting for a reply" : "No conversations here"}</p>
                  <button type="button" className="text-sm mt-1 text-violet-700 underline" onClick={() => handleFollowUpFilterChange("all")}>
                    Show all conversations
                  </button>
                </>
              ) : (
                <>
                  <p>No conversations yet</p>
                  <p className="text-sm mt-1">Start by composing a new message</p>
                </>
              )}
            </div>
          ) : (
            filteredConversations.map(conv => (
              <div
                key={conv.clientId}
                onClick={() => handleSelectConversation(conv)}
                className={`p-4 border-b border-gray-100 cursor-pointer hover:bg-gray-50 transition-colors ${
                  selectedConversation?.clientId === conv.clientId ? 'bg-violet-50 border-l-4 border-l-violet-500' : ''
                } ${conv.unreadCount > 0 ? 'bg-blue-50/50' : ''}`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full bg-violet-100 text-violet-700 flex items-center justify-center font-medium flex-shrink-0">
                    {conv.client ? `${conv.client.firstName[0]}${conv.client.lastName[0]}` : '?'}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className={`font-medium truncate ${conv.unreadCount > 0 ? 'text-gray-900' : 'text-gray-700'}`}>
                        {conv.client ? `${conv.client.firstName} ${conv.client.lastName}` : 'Unknown'}
                      </p>
                      <span className="hidden text-xs text-gray-500 flex-shrink-0 sm:inline">
                        {conv.lastMessage.sentAt 
                          ? formatLocalDate(new Date(conv.lastMessage.sentAt)) 
                          : formatLocalDate(new Date(conv.lastMessage.createdAt))}
                      </span>
                    </div>
                    <p className={`text-sm truncate mt-0.5 ${conv.unreadCount > 0 ? 'text-gray-900 font-medium' : 'text-gray-500'}`}>
                      {shortLinksText(conv.lastMessage.subject || conv.lastMessage.body, shortLinks)}
                    </p>
                    <div className="flex items-center gap-2 mt-1">
                      {conv.lastMessage.channel === "CHAT" ? (
                        <Badge variant="secondary" className="text-xs bg-violet-50 text-violet-700">
                          <MessageSquare className="h-3 w-3 mr-1" />
                          Chat
                        </Badge>
                      ) : conv.lastMessage.channel === "EMAIL" ? (
                        <Badge variant="secondary" className="text-xs bg-blue-50 text-blue-700">
                          <Mail className="h-3 w-3 mr-1" />
                          Email
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="text-xs bg-green-50 text-green-700">
                          <MessageSquare className="h-3 w-3 mr-1" />
                          SMS
                        </Badge>
                      )}
                      {conv.unreadCount > 0 && (
                        <Badge className="bg-violet-600 text-white text-xs">
                          {conv.unreadCount} new
                        </Badge>
                      )}
                    </div>
                    {followUpSettings && conv.followUp ? (
                      <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1">
                        <InboxFollowUpTags followUp={conv.followUp} now={followUpNow} />
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Message View */}
      <div className={`${selectedConversation ? "flex" : "hidden md:flex"} min-h-0 min-w-0 flex-1 flex-col bg-gray-50`}>
        {selectedConversation ? (
          <>
            {/* Conversation Header */}
            <div className="p-4 bg-white border-b border-gray-200">
              <div className="flex flex-wrap items-start justify-between gap-2 sm:gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="md:hidden"
                    onClick={() => setSelectedConversation(null)}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <div className={`w-10 h-10 rounded-full flex items-center justify-center font-medium ${
                    selectedConversation.isDraft ? 'bg-amber-100 text-amber-700' : 'bg-violet-100 text-violet-700'
                  }`}>
                    {selectedConversation.isDraft && !selectedClient ? (
                      <Edit3 className="h-5 w-5" />
                    ) : selectedClient ? (
                      `${selectedClient.firstName[0]}${selectedClient.lastName[0]}`
                    ) : '?'}
                  </div>
                  <div className="min-w-0">
                    <h2 className="truncate font-semibold text-gray-900">
                      {selectedConversation.isDraft && !selectedClient 
                        ? "New Message" 
                        : selectedClient 
                          ? `${selectedClient.firstName} ${selectedClient.lastName}`
                          : "Unknown"}
                    </h2>
                    <p className="truncate text-sm text-gray-500">
                      {selectedConversation.isDraft && !selectedClient 
                        ? "Select a recipient below" 
                        : selectedClient?.email}
                    </p>
                    {followUpSettings && selectedFollowUp && describeInboxWaiting(selectedFollowUp, followUpNow) ? (
                      <p className={`truncate text-xs ${selectedFollowUp.needsReply ? "font-medium text-red-700" : "text-gray-500"}`}>
                        {describeInboxWaiting(selectedFollowUp, followUpNow)}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
                  {selectedConversation.isDraft ? (
                    <Button 
                      variant="outline" 
                      size="sm"
                      className="w-full sm:w-auto"
                      onClick={handleCancelDraft}
                    >
                      <X className="h-4 w-4 mr-2" />
                      Cancel
                    </Button>
                  ) : selectedClient && (
                    <Link href={`/studio/clients/${selectedClient.id}`} className="w-full sm:w-auto">
                      <Button variant="outline" size="sm" className="w-full sm:w-auto">
                        <User className="h-4 w-4 mr-2" />
                        View Profile
                      </Button>
                    </Link>
                  )}
                </div>
              </div>
              {followUpSettings && !selectedConversation.isDraft && selectedConversation.clientId ? (
                <InboxFollowUpBar
                  clientId={selectedConversation.clientId}
                  followUp={selectedFollowUp}
                  settings={followUpSettings}
                  onChanged={handleFollowUpChanged}
                />
              ) : null}
            </div>

            {/* Draft - Client Selection */}
            {selectedConversation.isDraft && !selectedClient && (
              <div className="p-4 bg-white border-b border-gray-200">
                <div className="relative">
                  <label className="text-sm font-medium text-gray-700 mb-1 block">To:</label>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <Input
                      placeholder="Search for a client..."
                      value={clientSearch}
                      onChange={(e) => {
                        setClientSearch(e.target.value)
                        setShowClientDropdown(true)
                      }}
                      onFocus={() => setShowClientDropdown(true)}
                      className="pl-9"
                    />
                  </div>
                  
                  {/* Client Dropdown */}
                  {showClientDropdown && clientSearch && (
                    <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-60 overflow-y-auto">
                      {filteredClients.length > 0 ? (
                        filteredClients.map(client => (
                          <div
                            key={client.id}
                            onClick={() => handleSelectClient(client)}
                            className="p-3 hover:bg-violet-50 cursor-pointer border-b border-gray-100 last:border-b-0"
                          >
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-full bg-violet-100 flex items-center justify-center text-violet-700 text-sm font-medium">
                                {client.firstName[0]}{client.lastName[0]}
                              </div>
                              <div>
                                <p className="font-medium text-gray-900">{client.firstName} {client.lastName}</p>
                                <p className="text-sm text-gray-500">{client.email}</p>
                              </div>
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="p-4 text-center text-gray-500">
                          No clients found
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Selected Client Badge */}
            {selectedConversation.isDraft && selectedClient && (
              <div className="p-4 bg-white border-b border-gray-200">
                <div className="flex flex-col gap-2 rounded-lg bg-violet-50 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="w-8 h-8 rounded-full bg-violet-100 flex items-center justify-center text-violet-700 text-sm font-medium">
                      {selectedClient.firstName[0]}{selectedClient.lastName[0]}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-gray-900">{selectedClient.firstName} {selectedClient.lastName}</p>
                      <p className="truncate text-sm text-gray-500">{selectedClient.email}</p>
                    </div>
                  </div>
                  <Button 
                    variant="ghost" 
                    size="sm"
                    onClick={() => {
                      setSelectedClient(null)
                      setClientSearch("")
                    }}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* Messages */}
            <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-4">
              {loadingMessages ? (
                <div className="flex items-center justify-center h-full">
                  <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
                </div>
              ) : selectedConversation.isDraft && conversationMessages.length === 0 ? (
                <div className="flex items-center justify-center h-full text-gray-400">
                  <div className="text-center">
                    <Mail className="h-12 w-12 mx-auto mb-3 opacity-50" />
                    <p>Select a client and compose your message below</p>
                  </div>
                </div>
              ) : conversationMessages.length === 0 ? (
                <div className="flex items-center justify-center h-full text-gray-400">
                  <div className="text-center">
                    <Mail className="h-12 w-12 mx-auto mb-3 opacity-50" />
                    <p>No messages yet</p>
                  </div>
                </div>
              ) : (
                mergeThreadWithNotes(conversationMessages, followUpSettings ? threadNotes : []).map(item => {
                  if (item.kind === "note") {
                    return <InboxOutsideReplyNoteCard key={`note-${item.note.id}`} note={item.note} />
                  }
                  const msg = item.message
                  return (
                  <div
                    key={msg.id}
                    className={`flex ${msg.direction === 'OUTBOUND' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div className={`max-w-[85%] rounded-lg p-4 sm:max-w-lg ${
                      msg.direction === 'OUTBOUND' 
                        ? msg.channel === 'EMAIL'
                          ? 'bg-blue-600 text-white'
                          : msg.channel === 'SMS'
                            ? 'bg-green-600 text-white'
                            : 'bg-violet-600 text-white'
                        : 'bg-white border border-gray-200'
                    }`}>
                      {msg.subject && (
                        <p className={`mb-2 break-words font-medium ${msg.direction === 'OUTBOUND' ? 'text-white' : 'text-gray-900'}`}>
                          {msg.subject}
                        </p>
                      )}
                      <p className={`whitespace-pre-wrap break-words text-sm ${msg.direction === 'OUTBOUND' ? 'text-white' : 'text-gray-700'}`}>
                        <LinkifiedText
                          text={msg.body}
                          enabled={shortLinks}
                          linkClassName={msg.direction === 'OUTBOUND' ? 'text-white' : 'text-violet-700'}
                        />
                      </p>
                      <div className={`flex items-center gap-2 mt-2 text-xs ${
                        msg.direction === 'OUTBOUND' ? 'text-white/70' : 'text-gray-400'
                      }`}>
                        {msg.channel === 'EMAIL' ? <Mail className="h-3 w-3" /> : <MessageSquare className="h-3 w-3" />}
                        <span>{formatLocalDateTime(new Date(msg.sentAt || msg.createdAt))}</span>
                        {/* Owner and instructors share one conversation, so show who wrote each reply. */}
                        {msg.direction === 'OUTBOUND' && msg.fromName ? <span>• {msg.fromName}</span> : null}
                        {msg.direction === 'OUTBOUND' && msg.status === 'SENT' && <Check className="h-3 w-3" />}
                      </div>
                      {followUpSettings && msg.automaticLabel ? (
                        <p className="mt-1 text-[11px] text-white/80">{msg.automaticLabel}</p>
                      ) : null}
                    </div>
                  </div>
                  )
                })
              )}
            </div>

            {/* Error Message */}
            {error && (
              <div className="px-4 py-2 bg-red-50 border-t border-red-100">
                <div className="flex items-center gap-2 text-red-600 text-sm">
                  <AlertCircle className="h-4 w-4" />
                  {error}
                </div>
              </div>
            )}

            {/* Compose Area */}
            <div className="shrink-0 border-t border-gray-200 bg-white p-3 pb-20 sm:p-4 sm:pb-4 lg:pr-28">
              {/* Message Type Toggle */}
              <div className="mb-3 grid grid-cols-3 gap-2 rounded-lg bg-gray-100 p-1">
                <button
                  onClick={() => setComposeType("chat")}
                  className={`flex items-center justify-center gap-1 py-2 rounded-md text-xs sm:text-sm transition-colors ${
                    composeType === "chat" 
                      ? "bg-white text-violet-600 shadow-sm font-medium" 
                      : "text-gray-500 hover:text-gray-900"
                  }`}
                >
                  <MessageSquare className="h-4 w-4" />
                  <span>Chat</span>
                </button>
                <button
                  onClick={() => setComposeType("email")}
                  className={`flex items-center justify-center gap-1 py-2 rounded-md text-xs sm:text-sm transition-colors ${
                    composeType === "email" 
                      ? "bg-white text-blue-600 shadow-sm font-medium" 
                      : "text-gray-500 hover:text-gray-900"
                  }`}
                >
                  <Mail className="h-4 w-4" />
                  <span>Email</span>
                </button>
                <button
                  onClick={() => setComposeType("sms")}
                  disabled={!!(selectedClient && !selectedClient.phone)}
                  className={`flex items-center justify-center gap-1 py-2 rounded-md text-xs sm:text-sm transition-colors ${
                    composeType === "sms" 
                      ? "bg-white text-green-600 shadow-sm font-medium" 
                      : "text-gray-500 hover:text-gray-900"
                  } ${selectedClient && !selectedClient.phone ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  <MessageSquare className="h-4 w-4" />
                  <span>SMS</span>
                </button>
              </div>
              <p className="mb-3 text-xs text-gray-500">
                {composeType === "chat"
                  ? "Chat stays inside the shared inbox thread."
                  : composeType === "email"
                    ? "Email sends to the client and is mirrored into this thread."
                    : "SMS sends to the client and is mirrored into this thread."}
              </p>
              
              <InboxMessageComposer
                draftKey={selectedClient?.id || "none"}
                composeType={composeType}
                disabled={!selectedClient}
                sending={sending}
                onSend={handleSendMessage}
              />
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-gray-500">
            <div className="text-center">
              <Mail className="h-16 w-16 mx-auto mb-4 opacity-30" />
              <p className="text-lg font-medium">Select a conversation</p>
              <p className="text-sm">Choose a conversation from the list to view messages</p>
              <Button 
                className="mt-4 w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                onClick={handleCompose}
              >
                <Plus className="h-4 w-4 mr-2" />
                Start New Conversation
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
      ) : (
        /* ==================== SOCIAL INBOX ==================== */
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {/* Social Conversations List */}
          <div className={`${selectedSocialConv || socialComposing ? "hidden md:flex" : "flex"} min-h-0 w-full shrink-0 flex-col border-r border-gray-200 bg-white md:w-[22rem] lg:w-96`}>
            {/* Header */}
            <div className="p-4 border-b border-gray-200">
              <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h1 className="text-xl font-bold text-gray-900">Social DMs</h1>
                  {socialUnread > 0 && (
                    <p className="text-sm text-gray-500">{socialUnread} unread</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button 
                    variant="ghost" 
                    size="sm" 
                    onClick={fetchSocialConversations}
                  >
                    <RefreshCw className="h-4 w-4" />
                  </Button>
                  <Button 
                    size="sm" 
                    onClick={handleStartSocialCompose}
                    disabled={socialAccounts.length === 0}
                    className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                  >
                    <Plus className="h-4 w-4 mr-1" />
                    Compose
                  </Button>
                </div>
              </div>

              {socialAccounts.length === 0 ? (
                <div className="rounded-lg bg-violet-50 p-3 text-sm text-violet-700">
                  Connect your Instagram or TikTok in{" "}
                  <Link href="/studio/marketing/social" className="underline font-medium">
                    Social Media
                  </Link>{" "}
                  to see DMs here.
                </div>
              ) : (
                /* Search & Filter */
                <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                  <div className="relative w-full flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <Input
                      placeholder="Search conversations..."
                      value={socialSearchQuery}
                      onChange={(e) => setSocialSearchQuery(e.target.value)}
                      className="pl-9"
                    />
                  </div>
                  <Select value={socialPlatformFilter} onValueChange={(v) => setSocialPlatformFilter(v as typeof socialPlatformFilter)}>
                    <SelectTrigger className="w-full sm:w-32">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All</SelectItem>
                      <SelectItem value="INSTAGRAM">
                        <div className="flex items-center gap-2">
                          <Instagram className="h-3 w-3" />
                          Instagram
                        </div>
                      </SelectItem>
                      <SelectItem value="TIKTOK">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-xs">TT</span>
                          TikTok
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {/* Conversation List */}
            <div className="flex-1 overflow-y-auto">
              {filteredSocialConversations.length === 0 ? (
                <div className="text-center py-12 text-gray-500">
                  <Instagram className="h-12 w-12 mx-auto mb-3 opacity-50" />
                  <p>No conversations yet</p>
                  <p className="text-sm mt-1">Start by composing a new message</p>
                  {socialAccounts.length > 0 && (
                    <Button 
                      variant="outline" 
                      className="mt-3"
                      onClick={handleStartSocialCompose}
                    >
                      <Plus className="h-4 w-4 mr-2" />
                      Start a conversation
                    </Button>
                  )}
                </div>
              ) : (
                filteredSocialConversations.map(conv => (
                  <div
                    key={conv.conversationKey}
                    onClick={() => {
                      setSelectedSocialConv(conv)
                      setSocialComposing(false)
                      if (conv.account?.id) {
                        fetchSocialMessages(conv.account.id, conv.platformUserId)
                      }
                    }}
                    className={`p-4 border-b border-gray-100 cursor-pointer hover:bg-gray-50 transition-colors ${
                      selectedSocialConv?.conversationKey === conv.conversationKey ? 'bg-violet-50 border-l-4 border-l-violet-500' : ''
                    } ${conv.unreadCount > 0 ? 'bg-violet-50/50' : ''}`}
                  >
                    <div className="flex items-start gap-3">
                      <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${
                        conv.account?.platform === "INSTAGRAM" 
                          ? "bg-gradient-to-br from-purple-500 to-pink-500" 
                          : "bg-black"
                      }`}>
                        {conv.profilePicture ? (
                          <img src={conv.profilePicture} alt="" className="w-full h-full rounded-full object-cover" />
                        ) : conv.account?.platform === "INSTAGRAM" ? (
                          <Instagram className="h-5 w-5 text-white" />
                        ) : (
                          <span className="text-white font-bold text-sm">TT</span>
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className={`font-medium truncate ${conv.unreadCount > 0 ? 'text-gray-900' : 'text-gray-700'}`}>
                            {conv.platformUsername ? `@${conv.platformUsername}` : "Instagram user"}
                          </p>
                          <span className="hidden text-xs text-gray-500 flex-shrink-0 sm:inline">
                            {conv.lastMessage?.createdAt && formatLocalDate(new Date(conv.lastMessage.createdAt))}
                          </span>
                        </div>
                        <p className={`text-sm truncate mt-0.5 ${conv.unreadCount > 0 ? 'text-gray-900 font-medium' : 'text-gray-500'}`}>
                          {conv.lastMessage?.direction === "OUTBOUND" && "You: "}
                          {shortLinksText(conv.lastMessage?.content, shortLinks)}
                        </p>
                        <div className="flex items-center gap-2 mt-1">
                          {conv.account?.platform === "INSTAGRAM" ? (
                            <Badge variant="secondary" className="bg-violet-50 text-xs text-violet-700">
                              <Instagram className="h-3 w-3 mr-1" />
                              Instagram
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="text-xs bg-gray-100 text-gray-700">
                              <span className="font-bold mr-1">TT</span>
                              TikTok
                            </Badge>
                          )}
                          {conv.unreadCount > 0 && (
                            <Badge className="bg-violet-600 text-xs text-white">
                              {conv.unreadCount} new
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Social Message Thread or Compose */}
          <div className={`${selectedSocialConv || socialComposing ? "flex" : "hidden md:flex"} min-h-0 min-w-0 flex-1 flex-col bg-gray-50`}>
          {socialComposing ? (
            <>
              {/* Compose Header */}
              <div className="p-4 bg-white border-b border-gray-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setSocialComposing(false)}>
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-violet-100 text-violet-700">
                      <Edit3 className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-gray-900">New Message</p>
                      <p className="text-xs text-gray-500">Start a new conversation</p>
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setSocialComposing(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              {/* Compose Form */}
              <div className="flex-1 p-6 space-y-4 overflow-y-auto">
                {/* Platform & Account Selection */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-gray-700">Platform</label>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <Button
                        type="button"
                        variant={socialComposePlatform === "INSTAGRAM" ? "default" : "outline"}
                        className={`flex-1 ${socialComposePlatform === "INSTAGRAM" ? "bg-gradient-to-r from-purple-500 to-pink-500" : ""}`}
                        onClick={() => {
                          setSocialComposePlatform("INSTAGRAM")
                          const igAccount = socialAccounts.find(a => a.platform === "INSTAGRAM")
                          if (igAccount) setSocialComposeAccountId(igAccount.id)
                        }}
                      >
                        <Instagram className="h-4 w-4 mr-2" />
                        Instagram
                      </Button>
                      <Button
                        type="button"
                        variant={socialComposePlatform === "TIKTOK" ? "default" : "outline"}
                        className={`flex-1 ${socialComposePlatform === "TIKTOK" ? "bg-black" : ""}`}
                        onClick={() => {
                          setSocialComposePlatform("TIKTOK")
                          const ttAccount = socialAccounts.find(a => a.platform === "TIKTOK")
                          if (ttAccount) setSocialComposeAccountId(ttAccount.id)
                        }}
                      >
                        <span className="font-bold mr-2">TT</span>
                        TikTok
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="text-sm font-medium text-gray-700">Send From</label>
                    <Select
                      value={socialComposeAccountId}
                      onValueChange={setSocialComposeAccountId}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select account" />
                      </SelectTrigger>
                      <SelectContent>
                        {socialAccounts
                          .filter(a => a.platform === socialComposePlatform)
                          .map(account => (
                            <SelectItem key={account.id} value={account.id}>
                              @{account.username}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Recipient */}
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">To</label>
                  <Input
                    placeholder="@username"
                    value={socialComposeUsername}
                    onChange={(e) => setSocialComposeUsername(e.target.value)}
                  />
                  <p className="text-xs text-gray-500">Use replies from existing conversations for live sending. Username-only compose still needs provider recipient lookup.</p>
                </div>

                {/* Message */}
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">Message</label>
                  <Textarea
                    placeholder="Type your message..."
                    value={socialComposeMessage}
                    onChange={(e) => setSocialComposeMessage(e.target.value)}
                    rows={6}
                    className="resize-none"
                  />
                </div>

                {/* Note */}
                <div className="p-3 bg-blue-50 rounded-lg text-sm text-blue-700">
                  <p><strong>Note:</strong> Replying to a real inbound DM request or conversation can work live. Starting a brand-new social DM by username is not fully provider-ready yet because the APIs need the recipient&apos;s platform user ID.</p>
                </div>
              </div>

              {/* Send Button */}
              <div className="shrink-0 border-t border-gray-200 bg-white p-3 pb-20 sm:p-4 sm:pb-4 lg:pr-28">
                <div className="flex flex-col justify-end gap-3 sm:flex-row">
                  <Button variant="outline" className="w-full sm:w-auto" onClick={() => setSocialComposing(false)}>
                    Cancel
                  </Button>
                  <Button 
                    onClick={handleSendNewSocialMessage}
                    disabled={!socialComposeAccountId || !socialComposeUsername.trim() || !socialComposeMessage.trim() || sending}
                    className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                  >
                    {sending ? (
                      <><Loader2 className="h-4 w-4 animate-spin mr-2" /> Sending...</>
                    ) : (
                      <><Send className="h-4 w-4 mr-2" /> Send Message</>
                    )}
                  </Button>
                </div>
              </div>
            </>
          ) : selectedSocialConv ? (
            <>
              {/* Conversation Header */}
              <div className="p-4 bg-white border-b border-gray-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setSelectedSocialConv(null)}>
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <div className={`w-10 h-10 rounded-full flex items-center justify-center ${
                      selectedSocialConv.account?.platform === "INSTAGRAM" 
                        ? "bg-violet-100 text-violet-700" 
                        : "bg-gray-100 text-gray-700"
                    }`}>
                      {selectedSocialConv.account?.platform === "INSTAGRAM" ? (
                        <Instagram className="h-5 w-5" />
                      ) : (
                        <span className="font-bold">TT</span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-gray-900">
                        {selectedSocialConv.platformUsername ? `@${selectedSocialConv.platformUsername}` : "Instagram user"}
                      </p>
                      <p className="text-xs text-gray-500">via {selectedSocialConv.account?.platform || "Social"}</p>
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setSelectedSocialConv(null)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              {/* Messages */}
              <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-4">
                {socialMessages.map(msg => (
                  <div key={msg.id} className={`flex ${msg.direction === 'OUTBOUND' ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[85%] rounded-2xl px-4 py-2 sm:max-w-[70%] ${
                      msg.direction === 'OUTBOUND' 
                        ? 'bg-violet-600 text-white rounded-br-md' 
                        : 'bg-white shadow-sm rounded-bl-md'
                    }`}>
                      <p className="text-sm whitespace-pre-wrap break-words">
                        <LinkifiedText
                          text={msg.content}
                          enabled={shortLinks}
                          linkClassName={msg.direction === 'OUTBOUND' ? 'text-white' : 'text-violet-700'}
                        />
                      </p>
                      <p className={`text-xs mt-1 ${msg.direction === 'OUTBOUND' ? 'text-white/70' : 'text-gray-400'}`}>
                        {formatLocalDateTime(new Date(msg.createdAt))}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              {/* Compose */}
              <div className="shrink-0 border-t bg-white p-3 pb-20 sm:p-4 sm:pb-4 lg:pr-28">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <Textarea
                    placeholder="Type your message..."
                    value={newSocialMessage}
                    onChange={(e) => setNewSocialMessage(e.target.value)}
                    rows={2}
                    className="flex-1 resize-none"
                  />
                  <Button 
                    onClick={handleSendSocialMessage}
                    disabled={!newSocialMessage.trim() || sending}
                    className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                  >
                    {sending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-gray-500">
              <div className="text-center">
                <Instagram className="h-16 w-16 mx-auto mb-4 opacity-30" />
                <p className="text-lg font-medium">Select a conversation</p>
                <p className="text-sm">Choose a conversation from the list to view messages</p>
                {socialAccounts.length > 0 && (
                  <Button 
                    className="mt-4 w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                    onClick={handleStartSocialCompose}
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    Start New Conversation
                  </Button>
                )}
              </div>
            </div>
          )}
          </div>
        </div>
      )}
    </div>
  )
}

const InboxMessageComposer = memo(function InboxMessageComposer({
  draftKey,
  composeType,
  disabled,
  sending,
  onSend,
}: {
  draftKey: string
  composeType: "chat" | "email" | "sms"
  disabled: boolean
  sending: boolean
  onSend: (payload: { message: string; subject?: string }) => Promise<boolean>
}) {
  const [message, setMessage] = useState("")
  const [subject, setSubject] = useState("")

  useEffect(() => {
    setMessage("")
    setSubject("")
  }, [composeType, disabled, draftKey])

  const handleSend = async () => {
    if (!message.trim() || disabled || sending) return
    const sent = await onSend({
      message,
      subject: composeType === "email" ? subject : undefined,
    })
    if (sent) {
      setMessage("")
      setSubject("")
    }
  }

  return (
    <>
      {composeType === "email" && (
        <Input
          placeholder="Subject"
          value={subject}
          onChange={(event) => setSubject(event.target.value)}
          className="mb-2"
        />
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <Textarea
          placeholder={`Type your ${composeType === "chat" ? "chat" : composeType === "email" ? "email" : "SMS"} message...`}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          rows={3}
          className="flex-1"
        />
        <Button
          onClick={handleSend}
          disabled={!message.trim() || sending || disabled}
          className={`w-full sm:w-auto ${
            composeType === "email"
              ? "bg-blue-600 hover:bg-blue-700"
              : composeType === "sms"
                ? "bg-green-600 hover:bg-green-700"
                : "bg-violet-600 hover:bg-violet-700"
          }`}
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </div>
      {composeType === "sms" && <p className="text-xs text-gray-400 mt-1">{message.length}/160 characters</p>}
    </>
  )
})

type ThreadItem =
  | { kind: "message"; at: number; message: Message }
  | { kind: "note"; at: number; note: InboxOutsideReplyNote }

// "Replied outside CURRENT" notes sit in the thread at the time they were recorded.
function mergeThreadWithNotes(messages: Message[], notes: InboxOutsideReplyNote[]): ThreadItem[] {
  const items: ThreadItem[] = messages.map((message) => ({
    kind: "message",
    at: new Date(message.createdAt).getTime(),
    message,
  }))
  if (notes.length === 0) return items
  for (const note of notes) items.push({ kind: "note", at: new Date(note.createdAt).getTime(), note })
  return items.sort((a, b) => a.at - b.at)
}

// What the open thread shows; the quiet refresh reloads it only when this changes.
function threadSignature(conversation: Conversation | undefined) {
  if (!conversation) return "none"
  return [
    conversation.messageCount,
    conversation.lastMessage?.id,
    conversation.followUp?.lastCustomerMessageAt,
    conversation.followUp?.lastStudioReplyAt,
  ].join("|")
}

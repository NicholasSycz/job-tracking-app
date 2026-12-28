import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";

import { AssistantConversation, JobApplication, JobApplicationCreateInput, ViewType } from "./types";
import DashboardView from "./components/DashboardView";
import ApplicationsView from "./components/ApplicationsView";
import MessagesView from "./components/MessagesView";
import CalendarView from "./components/CalendarView";
import SettingsView from "./components/SettingsView";
import LoginView from "./components/LoginView";
import JobModal from "./components/JobModal";
import ConfirmModal from "./components/ConfirmModal";
import BulkImportModal from "./components/BulkImportModal";
import DesktopNav from "./components/layout/DesktopNav";
import Header from "./components/layout/Header";
import MobileBottomNav from "./components/layout/MobileBottomNav";
import { ToastProvider, useToast } from "./contexts/ToastContext";
import { useTheme } from "./contexts/ThemeContext";
import { useAuth } from "./hooks/useAuth";
import { useApplications } from "./hooks/useApplications";
import { useGoals } from "./hooks/useGoals";
import { useSettings } from "./hooks/useSettings";
import { useCalendarEvents } from "./hooks/useCalendarEvents";
import { useChat } from "./hooks/useChat";
import "./services/inbox";

const AnalyticsView = React.lazy(() => import("./components/AnalyticsView"));
const AssistantView = React.lazy(() => import("./components/assistant/AssistantView"));
const InboxView = React.lazy(() => import("./components/inbox/InboxView"));

const AppSession: React.FC<{ onSessionEnd: () => void }> = ({ onSessionEnd }) => {
  const { showError } = useToast();
  const { theme, toggleTheme } = useTheme();
  const darkMode = theme === "dark";
  const active = useRef(true);

  const {
    applications,
    isSaving,
    deletingIds,
    load: loadApplications,
    clear: clearApplications,
    save: saveApplication,
    remove: removeApplication,
    bulkDelete,
    bulkStatusUpdate,
    bulkImport,
  } = useApplications();

  const {
    currentGoal,
    goalHistory,
    loadCurrent: loadCurrentGoal,
    loadHistory: loadGoalHistory,
    updateGoal,
    updateGoalMet,
  } = useGoals();

  const {
    userSettings,
    setUserSettings,
    load: loadSettings,
    rememberJobSource,
    isSavingSource,
  } = useSettings(active);

  const {
    calendarEvents,
    load: loadEvents,
    createEvent,
    updateEvent,
    deleteEvent,
  } = useCalendarEvents();

  const [currentView, setCurrentView] = useState<ViewType>(() => {
    const view = new URLSearchParams(window.location.search).get("view");
    // Links from push notifications and the daily email open these views directly.
    return view === "applications" || view === "calendar" || view === "settings" || view === "messages" || view === "assistant" || view === "inbox" ? view : "dashboard";
  });
  const [conversation, setConversation] = useState<AssistantConversation | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<JobApplication | undefined>();
  const [searchQuery, setSearchQuery] = useState("");
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [calendarDay, setCalendarDay] = useState<Date>();
  const main = useRef<HTMLElement>(null);

  const navigate = useCallback((view: ViewType) => {
    setCalendarDay(undefined);
    setSearchQuery("");
    setCurrentView(view);
    main.current?.scrollTo({ top: 0, behavior: "instant" });
  }, []);

  const search = (value: string) => {
    if (value && currentView !== "analytics" && currentView !== "applications" && currentView !== "messages") {
      navigate("applications");
    }
    setSearchQuery(value);
  };

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const loadData = useCallback(async () => {
    try {
      await loadApplications();
      if (!active.current) return;

      // Goals, settings and calendar events load independently so one failing
      // request doesn't blank out the others (e.g. a failed events fetch must
      // not wipe userSettings and make custom job sources revert to defaults).
      const results = await Promise.allSettled([
        loadCurrentGoal(),
        loadGoalHistory(),
        loadSettings(),
        loadEvents(),
      ]);

      const failed = results.filter(
        (r): r is PromiseRejectedResult => r.status === "rejected"
      );
      if (!active.current) return;
      if (failed.length) {
        failed.forEach((r) =>
          console.error("Failed to load goals/settings/events:", r.reason)
        );
        showError("Partial load", "Some of your data couldn't be loaded. Please refresh.");
      }
    } catch (err) {
      if (!active.current) return;
      console.error("Backend connection failed.", err);
      showError("Connection Failed", "Unable to load your applications. Please try again.");
      clearApplications();
    }
  }, [
    loadApplications,
    clearApplications,
    loadCurrentGoal,
    loadGoalHistory,
    loadSettings,
    loadEvents,
    showError,
  ]);

  const { user, isLoading, pendingInviteToken, resetToken, login, logout, updateUser } = useAuth({
    onAuthenticated: loadData,
  });

  const chat = useChat(user);
  const { unreadCount } = chat;

  // Other tabs share the credentials used by HTTP and Socket.IO. Tear down
  // private data and the old socket together before restoring a new session.
  useEffect(() => {
    if (!user && !isLoading) return;
    const changed = (event: StorageEvent) => {
      if (event.storageArea !== localStorage) return;
      if (event.key === null || event.key === "auth_token" || event.key === "tenant_id") onSessionEnd();
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [user, isLoading, onSessionEnd]);

  const filteredApplications = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return applications;
    return applications.filter(
      (app) =>
        app.company.toLowerCase().includes(query) ||
        app.role.toLowerCase().includes(query) ||
        app.location?.toLowerCase().includes(query) ||
        app.notes?.toLowerCase().includes(query) ||
        app.description?.toLowerCase().includes(query)
    );
  }, [applications, searchQuery]);

  const openAddModal = useCallback(() => {
    setEditingJob(undefined);
    setIsModalOpen(true);
  }, []);

  const openEditModal = useCallback((job: JobApplication) => {
    setEditingJob(job);
    setIsModalOpen(true);
  }, []);

  const closeModal = useCallback(() => setIsModalOpen(false), []);

  const handleSaveApplication = async (job: JobApplication | JobApplicationCreateInput) => {
    await saveApplication(job);
    if (job.source && job.source !== editingJob?.source) {
      await rememberJobSource(job.source);
    }
  };

  const handleSignOut = useCallback(async () => {
    try {
      await logout();
      onSessionEnd();
    } catch (error) {
      showError("Unable to sign out", error instanceof Error ? error.message : "Please try again.");
    }
  }, [logout, onSessionEnd, showError]);

  const openImportModal = useCallback(() => setIsImportModalOpen(true), []);

  const refreshApplications = useCallback(() => {
    loadApplications().catch((err) => {
      console.error("Failed to reload applications", err);
      showError("Refresh Failed", "Your applications couldn't be reloaded. Please refresh.");
    });
  }, [loadApplications, showError]);

  useEffect(() => {
    const socket = chat.socket;
    socket?.on("assistant:finished", refreshApplications);
    return () => { socket?.off("assistant:finished", refreshApplications); };
  }, [chat.socket, refreshApplications]);

  if (!user) {
    return <LoginView onLogin={login} inviteToken={pendingInviteToken} initialResetToken={resetToken} />;
  }

  return (
    <div className="app-shell flex flex-col overflow-hidden transition-colors duration-300 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100">
      <DesktopNav
        user={user}
        currentView={currentView}
        unreadCount={unreadCount}
        darkMode={darkMode}
        onNavigate={navigate}
        onToggleTheme={toggleTheme}
        onSignOut={() => setShowLogoutConfirm(true)}
      />

      <main ref={main} className="app-main min-w-0 min-h-0 flex-1 overflow-y-auto scroll-smooth">
        <Header
          name={user.name}
          currentView={currentView}
          searchQuery={searchQuery}
          onSearchChange={search}
          onAddApplication={openAddModal}
        />

        <div className="app-content mx-auto">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center h-[60vh] text-slate-400">
              <Loader2 size={40} className="animate-spin mb-4 text-emerald-500" />
              <p className="font-bold uppercase tracking-widest text-[10px] animate-pulse">
                Loading your workspace…
              </p>
            </div>
          ) : (
            <>
              {currentView === "dashboard" && (
                <DashboardView
                  applications={applications}
                  user={user}
                  events={calendarEvents}
                  onCalendar={day => { navigate("calendar"); setCalendarDay(day); }}
                  onNavigate={navigate}
                  onAdd={openAddModal}
                  onEdit={openEditModal}
                  currentGoal={currentGoal}
                />
              )}
              {currentView === "applications" && (
                <ApplicationsView
                  applications={filteredApplications}
                  searchQuery={searchQuery}
                  currentUser={user}
                  onEdit={openEditModal}
                  onDelete={removeApplication}
                  onBulkDelete={bulkDelete}
                  onBulkStatusUpdate={bulkStatusUpdate}
                  onImport={openImportModal}
                  deletingIds={deletingIds}
                />
              )}
              {currentView === "analytics" && (
                <React.Suspense fallback={<p role="status" className="p-8 text-center">Loading analytics…</p>}>
                  <AnalyticsView applications={filteredApplications} jobSources={userSettings?.jobSources} user={user} onEdit={openEditModal} />
                </React.Suspense>
              )}
              {currentView === "calendar" && (
                <CalendarView
                  interviewTypes={userSettings?.interviewTypes}
                  initialDay={calendarDay}
                  applications={applications}
                  calendarEvents={calendarEvents}
                  onEditJob={openEditModal}
                  onCreateEvent={createEvent}
                  onUpdateEvent={updateEvent}
                  onDeleteEvent={deleteEvent}
                />
              )}
              {currentView === "messages" && (
                <MessagesView currentUser={user} chat={chat} search={searchQuery} />
              )}
              {currentView === "inbox" && (
                <React.Suspense fallback={<p role="status">Loading Smart Inbox…</p>}>
                  <InboxView applications={applications} userId={user.id} onRefresh={refreshApplications} />
                </React.Suspense>
              )}
              {currentView === "assistant" && (
                <React.Suspense fallback={<p role="status">Loading assistant…</p>}>
                  <AssistantView applications={applications} conversation={conversation} setConversation={setConversation}
                    onRefresh={refreshApplications} socket={chat.socket} onEdit={openEditModal} />
                </React.Suspense>
              )}
              {currentView === "settings" && (
                <SettingsView
                  user={user}
                  onUpdateUser={updateUser}
                  currentGoal={currentGoal}
                  goalHistory={goalHistory}
                  onUpdateGoal={updateGoal}
                  onUpdateGoalMet={updateGoalMet}
                  userSettings={userSettings}
                  onUpdateSettings={setUserSettings}
                  onArchiveChange={refreshApplications}
                />
              )}
            </>
          )}
        </div>
      </main>

      <JobModal
        isOpen={isModalOpen}
        onClose={closeModal}
        onSave={handleSaveApplication}
        editingJob={editingJob}
        currentUserId={user.id}
        isSaving={isSaving || isSavingSource}
        jobSources={userSettings?.jobSources ?? null}
        recruitingServices={userSettings?.recruitingServices ?? null}
        interviewTypes={userSettings?.interviewTypes ?? null}
      />

      <ConfirmModal
        isOpen={showLogoutConfirm}
        title="Sign Out"
        message="Are you sure you want to sign out? You'll need to log in again to access your applications."
        confirmLabel="Sign Out"
        cancelLabel="Stay"
        variant="danger"
        onConfirm={() => {
          setShowLogoutConfirm(false);
          handleSignOut();
        }}
        onCancel={() => setShowLogoutConfirm(false)}
      />

      <BulkImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImport={bulkImport}
      />

      <MobileBottomNav
        currentView={currentView}
        unreadCount={unreadCount}
        onNavigate={navigate}
        darkMode={darkMode}
        onToggleTheme={toggleTheme}
        onSignOut={() => setShowLogoutConfirm(true)}
      />
    </div>
  );
};

const App: React.FC = () => {
  const [sessionKey, setSessionKey] = useState(0);
  const endSession = useCallback(() => setSessionKey(key => key + 1), []);

  // Discard user data, modals and notifications together. Late responses belong
  // to the unmounted session and cannot populate the next account's state.
  return (
    <ToastProvider key={sessionKey}>
      <AppSession onSessionEnd={endSession} />
    </ToastProvider>
  );
};

export default App;

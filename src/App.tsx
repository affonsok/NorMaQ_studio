/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { AppRail } from './components/platform/AppRail';
import { AuditStudioView } from './components/platform/AuditStudioView';
import { CommandBar } from './components/platform/CommandBar';
import { GovernanceView } from './components/platform/GovernanceView';
import { KnowledgeHubView } from './components/platform/KnowledgeHubView';
import { LibraryDiffView } from './components/platform/LibraryDiffView';
import { LifecycleMocView } from './components/platform/LifecycleMocView';
import { LoginView } from './components/platform/LoginView';
import { ProjectHubView } from './components/platform/ProjectHubView';
import { RecurringKnowledgeView } from './components/platform/RecurringKnowledgeView';
import { RequirementsView } from './components/platform/RequirementsView';
import type {
  AuthUser,
  NormDocument,
  PlatformAlert,
  PlatformView,
  ProjectSummary,
  SearchHit,
} from './types/platform';
import {
  clearAuthSession,
  platformApi,
  setAuthSession,
  setOnUnauthorized,
} from './utils/platformApi';

export default function App() {
  const [activeView, setActiveView] = useState<PlatformView>('projetos');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [documents, setDocuments] = useState<NormDocument[]>([]);
  const [alerts, setAlerts] = useState<PlatformAlert[]>([]);
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [openMocsCount, setOpenMocsCount] = useState(0);
  const [suspectCount, setSuspectCount] = useState(0);
  const [citationDocCode, setCitationDocCode] = useState<string | null>(null);
  const [dataRefreshKey, setDataRefreshKey] = useState(0);

  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [authMessage, setAuthMessage] = useState<string | null>(null);

  const activeProject = activeProjectId ? projects.find((p) => p.id === activeProjectId) || null : null;

  const resetToLogin = useCallback((message?: string) => {
    clearAuthSession();
    setCurrentUser(null);
    setProjects([]);
    setActiveProjectId('');
    setDocuments([]);
    setAlerts([]);
    setUsers([]);
    setOpenMocsCount(0);
    setSuspectCount(0);
    setActiveView('projetos');
    setAuthMessage(message || null);
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      resetToLogin('Sua sessão expirou ou foi revogada. Faça login novamente.');
    });
    return () => setOnUnauthorized(null);
  }, [resetToLogin]);

  const refreshAlerts = useCallback(async () => {
    try {
      setAlerts(await platformApi.listAlerts());
    } catch {
      // ignora em reload transitório
    }
  }, []);

  const refreshDocuments = useCallback(async () => {
    try {
      setDocuments(await platformApi.listDocuments());
    } catch {
      // ignora
    }
  }, []);

  const refreshUsers = useCallback(async () => {
    try {
      setUsers(await platformApi.listUsers());
    } catch {
      setUsers([]);
    }
  }, []);

  const refreshProjectCounters = useCallback(async (projectId: string) => {
    try {
      const [mocs, reqs] = await Promise.all([
        platformApi.listMocs(projectId),
        platformApi.listRequirements(projectId),
      ]);
      setOpenMocsCount(
        mocs.filter((m) => !['Aprovado', 'Aprovado com Condições', 'Encerrado', 'Rejeitado'].includes(m.status)).length
      );
      setSuspectCount(reqs.filter((r) => r.suspectLink).length);
    } catch {
      // ignora
    }
  }, []);

  const refreshProjects = useCallback(async () => {
    const list = await platformApi.listProjects();
    setProjects(list);
    return list;
  }, []);

  // Carrega apenas o Escopo Global leve no login (sem carregar dados pesados de todos os projetos)
  const loadWorkspace = useCallback(async () => {
    setLoadingWorkspace(true);
    try {
      const [projList, docList, alertList] = await Promise.all([
        platformApi.listProjects(),
        platformApi.listDocuments(),
        platformApi.listAlerts(),
      ]);
      setProjects(projList);
      setDocuments(docList);
      setAlerts(alertList);
      setActiveProjectId('');
      setOpenMocsCount(0);
      setSuspectCount(0);
      setActiveView('projetos');
      await refreshUsers();
    } finally {
      setLoadingWorkspace(false);
    }
  }, [refreshUsers]);

  const handleOpenProject = useCallback(
    (projectId: string) => {
      setActiveProjectId(projectId);
      setActiveView('pasta_projeto');
      refreshProjectCounters(projectId);
    },
    [refreshProjectCounters]
  );

  const handleCloseProject = useCallback(() => {
    setActiveProjectId('');
    setOpenMocsCount(0);
    setSuspectCount(0);
    setCitationDocCode(null);
    setActiveView('projetos');
  }, []);

  const handleLogin = async (email: string, password: string) => {
    setAuthMessage(null);
    const res = await platformApi.login(email, password);
    setAuthSession(res.accessToken, res.refreshToken);
    setCurrentUser(res.user);
    await loadWorkspace();
  };

  const handleLogout = async () => {
    await platformApi.logout();
    resetToLogin();
  };

  const handleNavigateFromSearch = (view: PlatformView, hit: SearchHit) => {
    if (hit.docCode) setCitationDocCode(hit.docCode);
    setActiveView(view);
  };

  const handleJumpToCitation = (docCode: string) => {
    setCitationDocCode(docCode);
    setActiveView('biblioteca');
  };

  if (!currentUser) {
    return <LoginView onLogin={handleLogin} externalError={authMessage} />;
  }

  if (loadingWorkspace) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas text-sm text-ink-secondary">
        Carregando dados do servidor NorMaQ…
      </div>
    );
  }

  const projectRequiredViews: PlatformView[] = ['pasta_projeto', 'auditoria', 'biblioteca', 'requisitos', 'moc'];
  const needsProject = projectRequiredViews.includes(activeView) && !activeProject;

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      <AppRail
        activeView={activeView}
        hasActiveProject={Boolean(activeProject)}
        activeProjectCode={activeProject?.code || null}
        onSelect={setActiveView}
        openMocsCount={openMocsCount}
        suspectCount={suspectCount}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <CommandBar
          activeProject={activeProject}
          onCloseProject={handleCloseProject}
          alerts={alerts}
          onRefreshAlerts={refreshAlerts}
          currentUser={currentUser}
          onLogout={handleLogout}
          onNavigateFromSearch={handleNavigateFromSearch}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 p-4 sm:p-5 max-w-[1600px] w-full mx-auto">
          {(activeView === 'projetos' || needsProject) && (
            <ProjectHubView
              mode="list"
              projects={projects}
              activeProject={activeProject}
              currentUser={currentUser}
              onOpenProject={handleOpenProject}
              onNavigateView={setActiveView}
              onProjectCreated={async (newId) => {
                await refreshProjects();
                handleOpenProject(newId);
              }}
            />
          )}

          {activeView === 'pasta_projeto' && activeProject && (
            <ProjectHubView
              mode="folder"
              projects={projects}
              activeProject={activeProject}
              currentUser={currentUser}
              onOpenProject={handleOpenProject}
              onNavigateView={setActiveView}
              onProjectCreated={async (newId) => {
                await refreshProjects();
                handleOpenProject(newId);
              }}
            />
          )}

          {activeView === 'fontes' && (
            <KnowledgeHubView
              onRefreshAlerts={refreshAlerts}
              onDocumentsChanged={() => {
                refreshDocuments();
                if (activeProject) refreshProjectCounters(activeProject.id);
              }}
            />
          )}

          {activeView === 'recorrentes' && <RecurringKnowledgeView currentUser={currentUser} />}

          {activeView === 'biblioteca' && activeProject && (
            <LibraryDiffView
              projectId={activeProject.id}
              documents={documents}
              initialDocCode={citationDocCode}
            />
          )}

          {activeView === 'auditoria' && activeProject && (
            <AuditStudioView
              projectId={activeProject.id}
              currentUser={currentUser}
              documents={documents}
              onMocCreated={() => {
                refreshProjects();
                refreshProjectCounters(activeProject.id);
              }}
              onJumpToCitation={handleJumpToCitation}
            />
          )}

          {activeView === 'requisitos' && activeProject && (
            <RequirementsView
              key={`req-${activeProject.id}-${dataRefreshKey}`}
              projectId={activeProject.id}
              onBaselineChanged={() => {
                refreshProjects();
                refreshProjectCounters(activeProject.id);
              }}
              onJumpToCitation={handleJumpToCitation}
            />
          )}

          {activeView === 'moc' && activeProject && (
            <LifecycleMocView
              key={`moc-${activeProject.id}-${dataRefreshKey}`}
              project={activeProject}
              mode="projetos"
              currentUser={currentUser}
              onRefreshGlobal={() => {
                refreshProjects();
                refreshProjectCounters(activeProject.id);
              }}
            />
          )}

          {activeView === 'governanca' && (
            <GovernanceView
              currentUser={currentUser}
              users={users}
              projects={projects}
              activeProjectId={activeProject?.id || ''}
              onRefreshUsers={refreshUsers}
              onImported={async (projectId) => {
                await refreshProjects();
                if (projectId) await refreshProjectCounters(projectId);
                setDataRefreshKey((k) => k + 1);
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}

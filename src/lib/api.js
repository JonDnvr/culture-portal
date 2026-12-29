/**
 * One import point for every view. Calls go to Supabase, with row level
 * security doing the enforcing.
 */
import * as impl from './supabase.js';

/* auth: email and password in both modes, one organization per person */
export const getSession = (...a) => impl.getSession(...a);
export const onAuthChange = (...a) => impl.onAuthChange(...a);
export const signIn = (...a) => impl.signIn(...a);
export const signOut = (...a) => impl.signOut(...a);
export const changeOwnPassword = (...a) => impl.changeOwnPassword(...a);
export const ARRIVED_FROM_RESET = impl.ARRIVED_FROM_RESET;
export const onPasswordRecovery = (...a) => impl.onPasswordRecovery(...a);

/* administration: roles are assigned, never chosen by the person holding them */
export const createUser = (...a) => impl.createUser(...a);
export const sendWelcomeEmail = (...a) => impl.sendWelcomeEmail(...a);
export const updateUserRole = (...a) => impl.updateUserRole(...a);
export const removeUser = (...a) => impl.removeUser(...a);
export const resetUserPassword = (...a) => impl.resetUserPassword(...a);
export const createOrganization = (...a) => impl.createOrganization(...a);
export const listAllOrganizations = (...a) => impl.listAllOrganizations(...a);

/* three ways in: sign up, ask to join, reset a password */
export const createPortal = (...a) => impl.createPortal(...a);
export const linkInfo = (...a) => impl.linkInfo(...a);
export const openLink = (...a) => impl.openLink(...a);
export const renewLink = (...a) => impl.renewLink(...a);
export const unconfirmedMembers = (...a) => impl.unconfirmedMembers(...a);
export const getMyRequest = (...a) => impl.getMyRequest(...a);
export const cancelMyRequest = (...a) => impl.cancelMyRequest(...a);
export const orgInviteInfo = (...a) => impl.orgInviteInfo(...a);
export const acceptOrgInvite = (...a) => impl.acceptOrgInvite(...a);
export const listTeamChecks = (...a) => impl.listTeamChecks(...a);
export const listMyTeamChecks = (...a) => impl.listMyTeamChecks(...a);
export const claimTeamChecks = (...a) => impl.claimTeamChecks(...a);
export const listInvitedPeople = (...a) => impl.listInvitedPeople(...a);
export const listOrganizationNames = (...a) => impl.listOrganizationNames(...a);
export const requestAccess = (...a) => impl.requestAccess(...a);
export const listAccessRequests = (...a) => impl.listAccessRequests(...a);
export const approveRequest = (...a) => impl.approveRequest(...a);
export const declineRequest = (...a) => impl.declineRequest(...a);
export const requestPasswordReset = (...a) => impl.requestPasswordReset(...a);
export const resetPassword = (...a) => impl.resetPassword(...a);
export const clearExampleContent = (...a) => impl.clearExampleContent(...a);


/* organizations and content */
export const listMyOrganizations = (...a) => impl.listMyOrganizations(...a);
export const listMembers = (...a) => impl.listMembers(...a);
export const listCategories = (...a) => impl.listCategories(...a);
export const listValues = (...a) => impl.listValues(...a);
export const listSystemCategories = (...a) => impl.listSystemCategories(...a);
export const createSystemCategory = (...a) => impl.createSystemCategory(...a);
export const listBehaviors = (...a) => impl.listBehaviors(...a);

/* content editing: a culture champion can change anything in their organization */
export const updateOrganization = (...a) => impl.updateOrganization(...a);
export const setWeeklyBehavior = (...a) => impl.setWeeklyBehavior(...a);
export const setRecentWindow = (...a) => impl.setRecentWindow(...a);
export const setPulseCount = (...a) => impl.setPulseCount(...a);
export const setAutoAdvance = (...a) => impl.setAutoAdvance(...a);
export const setBotwCadence = (...a) => impl.setBotwCadence(...a);
export const setEmailOptOut = (...a) => impl.setEmailOptOut(...a);
export const getMyEmailPrefs = (...a) => impl.getMyEmailPrefs(...a);
export const setMyWeekly = (...a) => impl.setMyWeekly(...a);
export const setTeamDri = (...a) => impl.setTeamDri(...a);
export const getWeeklyDesk = (...a) => impl.getWeeklyDesk(...a);
export const weeklyEdit = (...a) => impl.weeklyEdit(...a);
export const getWeeklyIssue = (...a) => impl.getWeeklyIssue(...a);
export const weeklyChangeLoses = (...a) => impl.weeklyChangeLoses(...a);
export const weeklyPreview = (...a) => impl.weeklyPreview(...a);
export const recordExists = (...a) => impl.recordExists(...a);
export const listTeamEmails = (...a) => impl.listTeamEmails(...a);

/* billing */
export const getBilling = (...a) => impl.getBilling(...a);
export const setBillingRates = (...a) => impl.setBillingRates(...a);
export const setBillingStatus = (...a) => impl.setBillingStatus(...a);
export const cancelSubscription = (...a) => impl.cancelSubscription(...a);
export const resumeSubscription = (...a) => impl.resumeSubscription(...a);
export const listBillingEvents = (...a) => impl.listBillingEvents(...a);
export const choosePlan = (...a) => impl.choosePlan(...a);
export const startTrial = (...a) => impl.startTrial(...a);
export const addPaymentMethod = (...a) => impl.addPaymentMethod(...a);
export const manageBilling = (...a) => impl.manageBilling(...a);
export const setOverride = (...a) => impl.setOverride(...a);
export const setOrgLogo = (...a) => impl.setOrgLogo(...a);
export const getPlatformPricing = (...a) => impl.getPlatformPricing(...a);
export const setPlatformPricing = (...a) => impl.setPlatformPricing(...a);
export const getCampaignCounts = (...a) => impl.getCampaignCounts(...a);
export const getCampaignList = (...a) => impl.getCampaignList(...a);
export const setMemberActive = (...a) => impl.setMemberActive(...a);
export const billingToday = () => new Date().toISOString().slice(0, 10);
export const setRitualBehaviors = (...a) => impl.setRitualBehaviors(...a);
// R6, hosted only: local mode (legacy) has no rituals in systems and skips these.
export const setRitualSystems = (...a) => impl.setRitualSystems?.(...a);
export const setSessionRituals = (...a) => impl.setSessionRituals?.(...a);
export const reorderBehaviors = (...a) => impl.reorderBehaviors(...a);
export const saveSystem = (...a) => impl.saveSystem(...a);
export const setSystemAgenda = (...a) => impl.setSystemAgenda(...a);
export const listRhythms = (...a) => impl.listRhythms(...a);
export const saveRhythm = (...a) => impl.saveRhythm(...a);
export const setAgendaSlots = (...a) => impl.setAgendaSlots(...a);
export const updateRhythm = (...a) => impl.updateRhythm(...a);
export const deleteRhythm = (...a) => impl.deleteRhythm(...a);
export const setSessionPeople = (...a) => impl.setSessionPeople(...a);
export const listSessionPeople = (...a) => impl.listSessionPeople(...a);
export const listRhythmAttendance = (...a) => impl.listRhythmAttendance(...a);
export const setSessionPerson = (...a) => impl.setSessionPerson(...a);
export const setRsvp = (...a) => impl.setRsvp(...a);
export const seedSystem = (...a) => impl.seedSystem(...a);
export const archiveSystem = (...a) => impl.archiveSystem(...a);
export const getRollout = (...a) => impl.getRollout(...a);
export const getOffState = (...a) => impl.getOffState(...a);
export const askFeature = (...a) => impl.askFeature(...a);
export const trialState = (...a) => impl.trialState(...a);
export const trialTips = (...a) => impl.trialTips(...a);
export const cultureProgram = (...a) => impl.cultureProgram(...a);
export const startCultureRound = (...a) => impl.startCultureRound(...a);
export const previewRollout = (...a) => impl.previewRollout(...a);
export const setRollout = (...a) => impl.setRollout(...a);
export const snoozeRollout = (...a) => impl.snoozeRollout(...a);
export const setPackagesOffered = (...a) => impl.setPackagesOffered(...a);
export const listPackages = (...a) => impl.listPackages(...a);
export const deleteSystem = (...a) => impl.deleteSystem(...a);
export const listRitualFilters = (...a) => impl.listRitualFilters(...a);
export const saveRitualFilter = (...a) => impl.saveRitualFilter(...a);
export const deleteRitualFilter = (...a) => impl.deleteRitualFilter(...a);

/* measures: definitions, then a value per period */
export const listMeasures = (...a) => impl.listMeasures(...a);
export const createMeasure = (...a) => impl.createMeasure(...a);
export const updateMeasure = (...a) => impl.updateMeasure(...a);
export const deleteMeasure = (...a) => impl.deleteMeasure(...a);

/* iterations: one recorded run of a ritual */
export const recordIteration = (...a) => impl.recordIteration(...a);
/**
 * Lists return published records only. The app shell asks for drafts too
 * ({ includeDrafts: true }), which the database has already limited to the
 * person's own, and keeps them apart from everything that counts.
 */
const published = (p, opts) => p.then((rows) => (opts?.includeDrafts ? rows : rows.filter((r) => !r.is_draft)));
export const listIterations = (orgId, opts) => published(impl.listIterations(orgId, opts), opts);
export const getActivityHistory = (...a) => impl.getActivityHistory(...a);
export const shapeHistory = (...a) => impl.shapeHistory(...a);
export const getIteration = (...a) => impl.getIteration(...a);
export const deleteIteration = (...a) => impl.deleteIteration(...a);
export const deleteStory = (...a) => impl.deleteStory(...a);
/* R3: edit, publish a draft, delete */
export const updateStory = (...a) => impl.updateStory(...a);
export const updateRecognition = (...a) => impl.updateRecognition(...a);
export const updateIteration = (...a) => impl.updateIteration(...a);
export const liveInvite = (...a) => impl.liveInvite(...a);
export const startAsync = (...a) => impl.startAsync(...a);
export const listAnswers = (...a) => impl.listAnswers(...a);
export const saveAnswer = (...a) => impl.saveAnswer(...a);
export const closeAsync = (...a) => impl.closeAsync(...a);
export const startDecideAsync = (...a) => impl.startDecideAsync(...a);
export const decidePrompts = (...a) => impl.decidePrompts(...a);
export const parseRhythm = (...a) => impl.parseRhythm(...a);
export const getRecord = (...a) => impl.getRecord(...a);
export const recordsTied = (...a) => impl.recordsTied(...a);
export const addComment = (...a) => impl.addComment(...a);
export const editComment = (...a) => impl.editComment(...a);
export const deleteComment = (...a) => impl.deleteComment(...a);
export const react = (...a) => impl.react(...a);
export const roundEdit = (...a) => impl.roundEdit(...a);
export const adoptProposal = (...a) => impl.adoptProposal(...a);
export const adoptRitualProposal = (...a) => impl.adoptRitualProposal(...a);
export const adoptPracticeProposal = (...a) => impl.adoptPracticeProposal(...a);
export const finishPracticeChange = (...a) => impl.finishPracticeChange(...a);
export const publishRitualChange = (...a) => impl.publishRitualChange(...a);
export const publishBehavior = (...a) => impl.publishBehavior(...a);
export const publishBehaviorChange = (...a) => impl.publishBehaviorChange(...a);
export const setDigestEmails = (...a) => impl.setDigestEmails(...a);
export const getInbox = (...a) => impl.getInbox(...a);
export const inboxRead = (...a) => impl.inboxRead(...a);
export const listTeamUnread = (...a) => impl.listTeamUnread(...a);
export const shapeLibrary = (...a) => impl.shapeLibrary(...a);
export const listRecordCounts = (...a) => impl.listRecordCounts(...a);
export const listAdoptedProposals = (...a) => impl.listAdoptedProposals(...a);
export const recordMiles = (...a) => impl.recordMiles(...a);
export const listRecommendations = (...a) => impl.listRecommendations(...a);
export const declineProposal = (...a) => impl.declineProposal(...a);
export const lookForRecommendations = (...a) => impl.lookForRecommendations(...a);
export const addProposal = (...a) => impl.addProposal(...a);
export const promoteComment = (...a) => impl.promoteComment(...a);
export const voteProposal = (...a) => impl.voteProposal(...a);
export const withdrawProposal = (...a) => impl.withdrawProposal(...a);
export const chooseProposal = (...a) => impl.chooseProposal(...a);
export const setFollow = (...a) => impl.setFollow(...a);
export const getAwardGrant = (...a) => impl.getAwardGrant(...a);
export const listSessionDrafts = (...a) => impl.listSessionDrafts(...a);
export const addTranscript = (...a) => impl.addTranscript(...a);
export const listSessionRituals = (...a) => impl.listSessionRituals(...a);
export const setCapture = (...a) => impl.setCapture(...a);
export const decideSummary = (...a) => impl.decideSummary(...a);
export const sendDecided = (...a) => impl.sendDecided(...a);
export const reopenDecide = (...a) => impl.reopenDecide(...a);
export const setMeetingEmails = (...a) => impl.setMeetingEmails(...a);
export const setBriefEmails = (...a) => impl.setBriefEmails(...a);
export const sendRhythmEmail = (...a) => impl.sendRhythmEmail(...a);
export const archiveRecord = (...a) => impl.archiveRecord(...a);
export const lastEmailed = (...a) => impl.lastEmailed(...a);
export const deleteTeam = (...a) => impl.deleteTeam(...a);
export const listJoinRequests = (...a) => impl.listJoinRequests(...a);
export const askToJoin = (...a) => impl.askToJoin(...a);
export const dropJoinRequest = (...a) => impl.dropJoinRequest(...a);
export const setEmailReplies = (...a) => impl.setEmailReplies(...a);
export const undoEmailChange = (...a) => impl.undoEmailChange(...a);
export const listMyEmailChanges = (...a) => impl.listMyEmailChanges(...a);
export const setAsyncEmails = (...a) => impl.setAsyncEmails(...a);
export const listAsyncEmails = (...a) => impl.listAsyncEmails(...a);
export const listRhythmSends = (...a) => impl.listRhythmSends(...a);
export const listTeamCards = (...a) => impl.listTeamCards(...a);
export const makeTeamCard = (...a) => impl.makeTeamCard(...a);
export const setReminders = (...a) => impl.setReminders(...a);
export const getNotesAddress = (...a) => impl.getNotesAddress(...a);
export const listScribeImports = (...a) => impl.listScribeImports(...a);
export const settleScribeImport = (...a) => impl.settleScribeImport(...a);
export const listRhythmAnswers = (...a) => impl.listRhythmAnswers(...a);
export const updateAwardGrant = (...a) => impl.updateAwardGrant(...a);
export const deleteAwardGrant = (...a) => impl.deleteAwardGrant(...a);
export const deleteRecognition = (...a) => impl.deleteRecognition(...a);

/* single records for their own pages */
export const getStory = (...a) => impl.getStory(...a);
export const getRecognition = (...a) => impl.getRecognition(...a);
export const getRitual = (...a) => impl.getRitual(...a);

/* pulse rotation */
export const getPulseAssignment = (...a) => impl.getPulseAssignment(...a);
export const getPulseStatus = (...a) => impl.getPulseStatus(...a);
export const setPulseClosePct = (...a) => impl.setPulseClosePct(...a);
export const closePulseRound = (...a) => impl.closePulseRound(...a);
export const listPulseRounds = (...a) => impl.listPulseRounds(...a);
export const createValue = (...a) => impl.createValue(...a);
export const updateValue = (...a) => impl.updateValue(...a);
export const deleteValue = (...a) => impl.deleteValue(...a);
export const createBehavior = (...a) => impl.createBehavior(...a);
export const updateBehavior = (...a) => impl.updateBehavior(...a);
export const finishDrafts = (...a) => impl.finishDrafts(...a);
export const inviteIdeas = (...a) => impl.inviteIdeas(...a);
export const addIdea = (...a) => impl.addIdea(...a);
export const behaviorIdeas = (...a) => impl.behaviorIdeas(...a);
export const makeFinal = (...a) => impl.makeFinal(...a);
export const adoptValueProposal = (...a) => impl.adoptValueProposal(...a);
export const listArchivedBehaviors = (...a) => impl.listArchivedBehaviors(...a);
export const deleteBehavior = (...a) => impl.deleteBehavior(...a);

/* systems */
export const applySystem = (...a) => impl.applySystem(...a);
export const savePlacementTemplate = (...a) => impl.savePlacementTemplate(...a);
export const updatePlacement = (...a) => impl.updatePlacement(...a);
export const removePlacement = (...a) => impl.removePlacement(...a);

/* rituals */
export const listRituals = (...a) => impl.listRituals(...a);
export const createRitual = (...a) => impl.createRitual(...a);
export const saveRitualPractice = (...a) => impl.saveRitualPractice(...a);
export const updateRitual = (...a) => impl.updateRitual(...a);
export const deleteRitual = (...a) => impl.deleteRitual(...a);
export const applyRitual = (...a) => impl.applyRitual(...a);
export const unapplyRitual = (...a) => impl.unapplyRitual(...a);

/* stories and recognition */
export const listStories = (orgId, opts) => published(impl.listStories(orgId, opts), opts);
export const createStory = (...a) => impl.createStory(...a);
export const signAttachment = (...a) => impl.signAttachment(...a);
export const shareStoryByEmail = (...a) => impl.shareStoryByEmail(...a);
export const shareRecognitionByEmail = (...a) => impl.shareRecognitionByEmail(...a);
export const shareAwardByEmail = (...a) => impl.shareAwardByEmail(...a);
export const listRecognitions = (orgId, opts) => published(impl.listRecognitions(orgId, opts), opts);
export const createRecognition = (...a) => impl.createRecognition(...a);

/* measurement */
export const getPulse = (...a) => impl.getPulse(...a);
export const getPulseSheets = (...a) => impl.getPulseSheets(...a);
export const submitPulse = (...a) => impl.submitPulse(...a);
export const getPulseSpreadByRound = (...a) => impl.getPulseSpreadByRound(...a);

/* people: names, teams and pictures for everyone a page can mention */
export const listPeople = (...a) => impl.listPeople(...a);
export const uploadMyAvatar = (...a) => impl.uploadMyAvatar(...a);
export const removeMyAvatar = (...a) => impl.removeMyAvatar(...a);

/* teams: every member belongs to one */
export const listTeams = (...a) => impl.listTeams(...a);
export const createTeam = (...a) => impl.createTeam(...a);
export const updateTeam = (...a) => impl.updateTeam(...a);
export const listTeamMembers = (...a) => impl.listTeamMembers(...a);
export const addToTeam = (...a) => impl.addToTeam(...a);
export const leaveTeam = (...a) => impl.leaveTeam(...a);
export const removeFromTeam = (...a) => impl.removeFromTeam(...a);
export const keepTeam = (...a) => impl.keepTeam(...a);
export const listItemFiles = (...a) => impl.listItemFiles(...a);
export const listNoticeReads = (...a) => impl.listNoticeReads(...a);
export const listMyNoticeReads = (...a) => impl.listMyNoticeReads(...a);
export const markNoticesRead = (...a) => impl.markNoticesRead(...a);
export const archiveTeam = (...a) => impl.archiveTeam(...a);
export const startLive = (...a) => impl.startLive(...a);
export const getLiveSession = (...a) => impl.getLiveSession(...a);
export const liveSet = (...a) => impl.liveSet(...a);
export const sessionPick = (...a) => impl.sessionPick(...a);
export const sessionFocus = (...a) => impl.sessionFocus(...a);
export const sessionTell = (...a) => impl.sessionTell(...a);
export const listHighlights = (...a) => impl.listHighlights(...a);
export const addHighlight = (...a) => impl.addHighlight(...a);
export const deleteHighlight = (...a) => impl.deleteHighlight(...a);
export const highlightBecame = (...a) => impl.highlightBecame(...a);
export const joinLive = (...a) => impl.joinLive(...a);
export const setRoomStatus = (...a) => impl.setRoomStatus(...a);
export const linkItem = (...a) => impl.linkItem(...a);
export const rateSession = (...a) => impl.rateSession(...a);
export const listRatings = (...a) => impl.listRatings(...a);
export const listRatingsShown = (...a) => impl.listRatingsShown(...a);
export const closeRating = (...a) => impl.closeRating(...a);
export const subscribeLive = (...a) => impl.subscribeLive(...a);
export const subscribeOrgLive = (...a) => impl.subscribeOrgLive(...a);

/* awards: an organization's catalog, and the grants leaders make from it */
export const listAwardTypes = (...a) => impl.listAwardTypes(...a);
export const saveAwardType = (...a) => impl.saveAwardType(...a);
export const listAwardGrants = (orgId, opts) => published(impl.listAwardGrants(orgId, opts), opts);
export const grantAward = (...a) => impl.grantAward(...a);

/* fluency: the reading steps, private to each person */
export const listMyFluencyMarks = (...a) => impl.listMyFluencyMarks(...a);
export const markFluency = (...a) => impl.markFluency(...a);

/* Miles, the coach (server only) */
export const askMiles = (...a) => impl.askMiles(...a);
export const draftRecognition = (...a) => impl.draftRecognition(...a);
export const draftFromDocument = (...a) => impl.draftFromDocument(...a);
export const saveImportedBehaviors = (...a) => impl.saveImportedBehaviors(...a);
export const listMilesThreads = (...a) => impl.listMilesThreads(...a);
export const getMilesThread = (...a) => impl.getMilesThread(...a);
export const rateMilesMessage = (...a) => impl.rateMilesMessage(...a);
export const getAiUsage = (...a) => impl.getAiUsage(...a);

/* one thing into the next (R11.3) */
export const myWeek = (...a) => impl.myWeek(...a);
export const dismissNotice = (...a) => impl.dismissNotice(...a);
export const isDismissed = (...a) => impl.isDismissed(...a);
export const makeCalendarLink = (...a) => impl.makeCalendarLink(...a);
export const myCalendar = (...a) => impl.myCalendar(...a);
export const resetCalendarLinks = (...a) => impl.resetCalendarLinks(...a);
export const setWeekEmails = (...a) => impl.setWeekEmails(...a);
export const proposalConcerns = (...a) => impl.proposalConcerns(...a);
export const answerConcerns = (...a) => impl.answerConcerns(...a);
export const checkDecision = (...a) => impl.checkDecision(...a);
export const decisionMeasure = (...a) => impl.decisionMeasure(...a);

/* Execute (R8) and the edits Miles proposes (server only) */
export {
  listStrategy, saveStrategy, deleteStrategy, listItems, saveItem, setDecisionRight, issueWork, deleteItem, listItemEventsBetween, listMilesEvents,
  getFollowThrough, updateBehaviorField, savePractice, undoPractice, updateRitualField, setMilesActions, coachUpdateItem,
  listPeriodData, saveMeasureGoal, saveMeasureValue, setItemWeek, closeVersion, reviseVersion, renameVersion, planAhead, setVersionArchived, combineRocks
} from './execute.js';

// The Workshop board (R11.13).
export const boardCall = (...a) => impl.boardCall(...a);
export const subscribeBoard = (...a) => impl.subscribeBoard(...a);
export const boardHelp = (...a) => impl.boardHelp(...a);
export const subscribeSg = (...a) => impl.subscribeSg(...a);
export const suggestSituations = (...a) => impl.suggestSituations(...a);
export const draftPracticeFor = (...a) => impl.draftPracticeFor(...a);

/* Bundles (R11.18). */
export const syncPeople = (...a) => impl.syncPeople(...a);
export const seatQuote = (...a) => impl.seatQuote(...a);
export const peopleQuote = (...a) => impl.peopleQuote(...a);
export const approvePeople = (...a) => impl.approvePeople(...a);
export const quoteBundle = (...a) => impl.quoteBundle(...a);
export const chooseBundle = (...a) => impl.chooseBundle(...a);
export const keepPlan = (...a) => impl.keepPlan(...a);
export const buyMiles = (...a) => impl.buyMiles(...a);
export const superSetBundle = (...a) => impl.superSetBundle(...a);
export const getBundlePricing = (...a) => impl.getBundlePricing(...a);
export const setBundlePricing = (...a) => impl.setBundlePricing(...a);
export const getAllBundlePricing = (...a) => impl.getAllBundlePricing(...a);
export const getMilesAllowances = (...a) => impl.getMilesAllowances(...a);
export const setMilesAllowance = (...a) => impl.setMilesAllowance(...a);

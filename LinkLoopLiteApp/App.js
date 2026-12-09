import './config/fontScaling';
import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { DarkTheme, NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { CardStyleInterpolators, createStackNavigator } from '@react-navigation/stack';
import * as Linking from 'expo-linking';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { haptic } from './config/haptics';

const TransparentTheme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: 'transparent', card: 'transparent' },
};

// Import context
import { AuthProvider, useAuth } from './context/AuthContext';
import { BadgeProvider, useBadges } from './context/BadgeContext';
import { ThemeProvider, useDesign } from './context/ThemeContext';
import { T, themed } from './config/themeMap';
import { HeaderHomeButton } from './components/ScreenHeader';
import { ToastProvider } from './context/ToastContext';
import { ViewingProvider } from './context/ViewingContext';

// Import screens
import DemoBanner from './components/DemoBanner';
import HealthDisclaimer from './components/HealthDisclaimer';
import OfflineBanner from './components/OfflineBanner';
import AchievementsScreen from './screens/AchievementsScreen';
import AlertsScreen from './screens/AlertsScreen';
import AskLoopScreen from './screens/AskLoopScreen';
import CGMScreen from './screens/CGMScreen';
import CareCircleScreen from './screens/CareCircleScreen';
import ChallengesScreen from './screens/ChallengesScreen';
import ChatScreen from './screens/ChatScreen';
import DexcomConnectScreen from './screens/DexcomConnectScreen';
import GlucoseStoryScreen from './screens/GlucoseStoryScreen';
import GroupChatScreen from './screens/GroupChatScreen';
import HomeScreen from './screens/HomeScreen';
import InsightsScreen from './screens/InsightsScreen';
import LoginScreen from './screens/LoginScreen';
import MessagesScreen from './screens/MessagesScreen';
import MoodScreen from './screens/MoodScreen';
import OnboardingScreen, { checkNeedsOnboarding, markOnboardingComplete } from './screens/OnboardingScreen';
import ProfileScreen from './screens/ProfileScreen';
import EmailRequiredScreen from './screens/EmailRequiredScreen';
import SettingsScreen from './screens/SettingsScreen';
import { PUMP_FEATURE_ENABLED } from './services/pump/featureFlag';
import PumpScreen from './screens/PumpScreen';
import SharedPumpScreen from './screens/SharedPumpScreen';
import PumpConnectScreen from './screens/PumpConnectScreen';
import SiriShortcutsScreen from './screens/SiriShortcutsScreen';
import SuppliesScreen from './screens/SuppliesScreen';
import WatchSyncScreen from './screens/WatchSyncScreen';
import WeeklyReportScreen from './screens/WeeklyReportScreen';

const Tab = createBottomTabNavigator();
const Stack = createStackNavigator();
const navigationRef = createNavigationContainerRef();

// Deep link configuration for Google Assistant App Actions & iOS Siri
const linking = {
  prefixes: [Linking.createURL('/'), 'linkloop://'],
  config: {
    screens: {
      Main: {
        screens: {
          Home: 'home',
          Circle: 'circle',
        },
      },
      CGMDetail: 'glucose/check',
      Messages: 'messages',
      Insights: 'insights',
      AskLoop: 'askloop',
      GlucoseStory: 'story',
      ...(PUMP_FEATURE_ENABLED ? { Pump: 'pump', PumpConnect: 'pump/connect' } : {}),
      Alerts: 'alerts',
      Profile: 'profile',
      Settings: 'settings',
      WatchSync: 'watch',
      Supplies: 'supplies',
      Mood: 'mood',
      Challenges: 'challenges',
      Achievements: 'achievements',
      WeeklyReport: 'weekly-report',
      DexcomConnect: 'dexcom',
      SiriShortcuts: 'siri',
      SharedPump: 'shared-pump',
    },
  },
};

// ── Shared tab icon with Loop Blue active-glow pip ─────────────────
function TabIcon({ iconName, focusedIconName, focused, color }) {
  const { p } = useDesign();
  return (
    <View style={[styles.tabIcon, focused && { backgroundColor: p.ink, shadowColor: p.mode === 'night' ? '#000' : '#2A2112', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 5 } }]}>
      <Ionicons name={focused ? focusedIconName : iconName} size={21} color={focused ? p.inkOnInk : color} />
    </View>
  );
}

function LoopTabIcon(props) {
  return <TabIcon {...props} iconName="sparkles-outline" focusedIconName="sparkles" />;
}

function tabOptions(insets, p) {
  const night = p.mode === 'night';
  return {
    lazy: false,
    tabBarActiveTintColor: p.ink,
    tabBarInactiveTintColor: p.inkSoft,
    // A floating pill: inset from the screen edges with a layered shadow.
    tabBarStyle: {
      height: 70,
      marginHorizontal: 16,
      marginBottom: Math.max(insets.bottom, 12),
      paddingTop: 8,
      paddingBottom: 8,
      borderRadius: 35,
      borderTopWidth: 0,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: night ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.9)',
      backgroundColor: night ? '#24211A' : '#FBF8F0',
      shadowColor: night ? '#000' : '#2A2112',
      shadowOpacity: night ? 0.6 : 0.22,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 14 },
      elevation: 0,
    },
    tabBarItemStyle: { borderRadius: 28 },
    tabBarLabelStyle: { fontSize: 12, fontWeight: '700' },
    tabBarAllowFontScaling: false,
    headerStyle: { backgroundColor: T('#17191C', 'background') },
    headerTintColor: T('#F4F7F0', 'text'),
    headerTitleStyle: { fontWeight: 'bold' },
  };
}

function MainTabs() {
  const { alertCount, unreadCount } = useBadges();
  const insets = useSafeAreaInsets();
  const careCount = alertCount + unreadCount;
  const { p } = useDesign();

  return (
    <Tab.Navigator
      screenListeners={{ tabPress: () => haptic.light() }}
      screenOptions={{ ...tabOptions(insets, p), headerShown: false, sceneStyle: { backgroundColor: p.bg } }}
    >
      <Tab.Screen name="Home" component={HomeScreen} options={{
        tabBarLabel: 'Today',
        tabBarIcon: (props) => <TabIcon {...props} iconName="home-outline" focusedIconName="home" />,
      }} />
      <Tab.Screen name="Circle" component={CareCircleScreen} options={{
        tabBarLabel: 'Care',
        tabBarBadge: careCount > 0 ? careCount : undefined,
        tabBarIcon: (props) => <TabIcon {...props} iconName="people-outline" focusedIconName="people" />,
      }} />
      <Tab.Screen name="AskLoop" component={AskLoopScreen} options={{
        tabBarLabel: 'Ask Loop',
        tabBarIcon: (props) => <LoopTabIcon {...props} />,
      }} />
    </Tab.Navigator>
  );
}

function AppNavigator() {
  const { isAuthenticated, isLoading, user, isDemo } = useAuth();
  const { p } = useDesign();
  // B1 onboarding gate: null = still checking, true = funnel needed.
  const [needsOnboarding, setNeedsOnboarding] = useState(null);

  useEffect(() => {
    let cancelled = false;
    if (!isAuthenticated || !user) {
      setNeedsOnboarding(false);
      return undefined;
    }
    if (isDemo) {
      // Demo explores the full app directly — never the setup funnel.
      setNeedsOnboarding(false);
      return undefined;
    }
    setNeedsOnboarding(null);
    checkNeedsOnboarding(user)
      .then((needed) => { if (!cancelled) setNeedsOnboarding(needed); })
      .catch(() => { if (!cancelled) setNeedsOnboarding(false); });
    return () => { cancelled = true; };
  }, [isAuthenticated, isDemo, user?.id, user?.email]);

  const completeOnboarding = async () => {
    await markOnboardingComplete(user);
    setNeedsOnboarding(false);
  };

  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        <Text style={styles.loadingLogo}>∞ LinkLoop</Text>
        <ActivityIndicator size="large" color={T("#5EA8E8", 'text')} />
      </View>
    );
  }

  if (isAuthenticated && user && !user.email) {
    return <EmailRequiredScreen />;
  }

  if (isAuthenticated && needsOnboarding === null) {
    // Brief gate check (flag + connection status) — avoid flashing the
    // tabs at a brand-new user before routing them into setup.
    return (
      <View style={styles.loadingContainer}>
        <Text style={styles.loadingLogo}>∞ LinkLoop</Text>
        <ActivityIndicator size="large" color={T("#5EA8E8", 'text')} />
      </View>
    );
  }

  return (
    <Stack.Navigator screenOptions={{
      headerShown: false,
      // Opaque cards: a transparent card left the Home screen underneath
      // showing through every pushed screen (its profile button appeared
      // behind each header's Home pill).
      cardStyle: { backgroundColor: p.bg },
      cardStyleInterpolator: CardStyleInterpolators.forHorizontalIOS,
      transitionSpec: {
        open: { animation: 'timing', config: { duration: 200 } },
        close: { animation: 'timing', config: { duration: 200 } },
      },
    }}>
      {isAuthenticated ? (
        needsOnboarding ? (
        <>
          <Stack.Screen name="Onboarding">
            {(props) => <OnboardingScreen {...props} onComplete={completeOnboarding} />}
          </Stack.Screen>
          <Stack.Screen
            name="DexcomConnect"
            component={DexcomConnectScreen}
            options={{
              headerShown: false,
            }}
          />
          <Stack.Screen
            name="Settings"
            component={SettingsScreen}
            options={{
              headerShown: false,
              title: 'Settings',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
        </>
        ) : (
        <>
          <Stack.Screen
            name="Main"
            component={MainTabs}
          />
          <Stack.Screen name="Profile" component={ProfileScreen} options={{ headerShown: false }} />
          <Stack.Screen
            name="CGMDetail"
            component={CGMScreen}
            options={{
              headerShown: true,
              title: 'Glucose Timeline',
              headerRight: () => <HeaderHomeButton />,
              headerStyle: { backgroundColor: T('#081328', 'background') },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: '700' },
            }}
          />
          <Stack.Screen
            name="Messages"
            component={MessagesScreen}
            options={{
              headerShown: false,
              title: 'Messages',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Supplies"
            component={SuppliesScreen}
            options={{
              headerShown: false,
              title: 'My Supplies',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Chat"
            component={ChatScreen}
            options={{
              headerShown: true,
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="GroupChat"
            component={GroupChatScreen}
            options={{
              headerShown: true,
              title: 'Care Circle Group',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Alerts"
            component={AlertsScreen}
            options={{
              headerShown: false,
              title: 'CGM Alerts',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Insights"
            component={InsightsScreen}
            options={{
              headerShown: false,
              title: 'Insights',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Mood"
            component={MoodScreen}
            options={{
              headerShown: false,
              title: 'Mood & Notes',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="DexcomConnect"
            component={DexcomConnectScreen}
            options={{
              headerShown: false,
            }}
          />
          {PUMP_FEATURE_ENABLED && (
          <Stack.Screen
            name="Pump"
            component={PumpScreen}
            options={{
              headerShown: false,
            }}
          />
          )}
          {PUMP_FEATURE_ENABLED && (
          <Stack.Screen
            name="SharedPump"
            component={SharedPumpScreen}
            options={{ headerShown: false }}
          />
          )}
          {PUMP_FEATURE_ENABLED && (
          <Stack.Screen
            name="PumpConnect"
            component={PumpConnectScreen}
            options={{
              headerShown: false,
            }}
          />
          )}
          <Stack.Screen
            name="WatchSync"
            component={WatchSyncScreen}
            options={{
              headerShown: false,
              title: 'Apple Watch',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Settings"
            component={SettingsScreen}
            options={{
              headerShown: false,
              title: 'Settings',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Achievements"
            component={AchievementsScreen}
            options={{
              headerShown: false,
              title: 'Achievements',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="AskLoop"
            component={AskLoopScreen}
            options={{
              headerShown: false,
              title: 'Ask Loop',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="SiriShortcuts"
            component={SiriShortcutsScreen}
            options={{
              headerShown: false,
              title: Platform.OS === 'ios' ? 'Siri Shortcuts' : 'Voice Shortcuts',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="WeeklyReport"
            component={WeeklyReportScreen}
            options={{
              headerShown: false,
              title: 'Weekly Report',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="GlucoseStory"
            component={GlucoseStoryScreen}
            options={{
              headerShown: false,
              title: 'Glucose Story',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Challenges"
            component={ChallengesScreen}
            options={{
              headerShown: false,
              title: 'Challenges',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: T('#fff', 'text'),
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
        </>
        )
      ) : (
        <Stack.Screen name="Login" component={LoginScreen} />
      )}
    </Stack.Navigator>
  );
}

function AppBackground() {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: T('#101214', 'background') }]} />;
}

export default function App() {
  // Navigate to the right screen when user taps a push notification
  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(response => {
      const data = response.notification.request?.content?.data;
      if (!navigationRef.isReady()) return;
      if (data?.type === 'daily_insight') {
        navigationRef.navigate('Insights');
      } else if (data?.type === 'overnight_report' || data?.type === 'daily_summary') {
        navigationRef.navigate('WeeklyReport');
      } else if (data?.type === 'newMessage') {
        if (data?.circleId) {
          navigationRef.navigate('Messages', { openCircleId: data.circleId });
        } else {
          navigationRef.navigate('Messages');
        }
      } else if (data?.type === 'groupMessage') {
        navigationRef.navigate('GroupChat');
      } else if (data?.type === 'alert' || data?.type === 'acknowledgment') {
        navigationRef.navigate('Alerts');
      } else if (data?.type === 'supply_low') {
        navigationRef.navigate('Supplies');
      }
    });
    return () => subscription.remove();
  }, []);

  // Handle "Hey Google, log glucose in LinkLoop" deep link
  useEffect(() => {
    const handleDeepLink = ({ url }) => {
      if (!url || !navigationRef.isReady()) return;
      if (url.includes('glucose/log')) {
        // Navigate to CGM screen — the log modal param triggers the add reading modal
        navigationRef.navigate('CGMDetail', { openAddModal: true });
      }
    };
    const sub = Linking.addEventListener('url', handleDeepLink);
    // Also check if the app was cold-started via a log deep link
    Linking.getInitialURL().then((url) => {
      if (url) handleDeepLink({ url });
    });
    return () => sub.remove();
  }, []);

  return (
    <ErrorBoundary>
    <SafeAreaProvider>
    <ThemeProvider>
      <AuthProvider>
        <ViewingProvider>
          <BadgeProvider>
          <ToastProvider>
          <ThemedShell />
          </ToastProvider>
          </BadgeProvider>
        </ViewingProvider>
      </AuthProvider>
    </ThemeProvider>
    </SafeAreaProvider>
    </ErrorBoundary>
  );
}

// Everything below the providers. Keyed by design mode so the whole
// navigation tree remounts, and every screen re-reads the palette, when
// the user switches Ivory / Night.
function ThemedShell() {
  const { p, mode } = useDesign();
  return (
    <View key={mode} style={[styles.root, { backgroundColor: p.bg }]}>
      <AppBackground />
      <NavigationContainer ref={navigationRef} theme={TransparentTheme} linking={linking}>
        <StatusBar style={p.statusBar} backgroundColor={p.bg} />
        <AppNavigator />
        <HealthDisclaimer />
      </NavigationContainer>
      <OfflineBanner />
      <DemoBanner />
    </View>
  );
}

// Global error boundary — catches JS crashes and shows a friendly
// recovery screen (B14). Raw error details are development-only: in
// production the user sees a calm message and a reload button, never a
// stack trace. Tapping reload resets the boundary state and re-renders
// the app tree.
import { Component, createElement } from 'react';
class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { hasError: false, error: null }; }
  static getDerivedStateFromError(error) { return { hasError: true, error }; }
  componentDidCatch(error, info) { console.error('ErrorBoundary caught:', error, info); }
  handleReload = () => { this.setState({ hasError: false, error: null }); };
  render() {
    if (this.state.hasError) {
      const children = [
        createElement(Text, { key: 'mark', style: { color: T('#5EA8E8', 'text'), fontSize: 52, fontWeight: '900', marginBottom: 10 } }, '∞'),
        createElement(Text, { key: 'title', style: { color: T('#FFFFFF', 'text'), fontSize: 22, fontWeight: '800', marginBottom: 10, textAlign: 'center' } }, 'Something went wrong'),
        createElement(Text, { key: 'body', style: { color: T('rgba(255,255,255,0.65)', 'text'), fontSize: 15, lineHeight: 21, textAlign: 'center', marginBottom: 26 } },
          'The app hit a snag. Your data is safe — tap below to reload.'),
        createElement(TouchableOpacity, {
          key: 'reload',
          onPress: this.handleReload,
          accessibilityRole: 'button',
          accessibilityLabel: 'Reload the app',
          style: { backgroundColor: T('#5EA8E8', 'background'), borderRadius: 14, paddingVertical: 14, paddingHorizontal: 34 },
        }, createElement(Text, { style: { color: T('#FFFFFF', 'text'), fontSize: 16, fontWeight: '800' } }, 'Tap to reload')),
      ];
      if (__DEV__ && this.state.error) {
        children.push(
          createElement(Text, { key: 'devmsg', style: { color: T('#FFB648', 'text'), fontSize: 12, marginTop: 22, textAlign: 'center' } },
            String(this.state.error?.message || this.state.error)),
          createElement(Text, { key: 'devstack', style: { color: T('rgba(255,255,255,0.4)', 'text'), fontSize: 10, marginTop: 8, textAlign: 'center' } },
            String(this.state.error?.stack || '').slice(0, 500))
        );
      }
      return createElement(View, { style: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: T('#05070D', 'background'), padding: 30 } }, children);
    }
    return this.props.children;
  }
}

const styles = themed(StyleSheet.create({
  root: { flex: 1 },
  tabBar: {
    backgroundColor: '#17191C',
    borderTopColor: '#2C3136',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 5,
    elevation: 0,
  },
  tabIcon: { width: 42, height: 28, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  tabIconSelected: { backgroundColor: 'rgba(128,128,128,0.16)' },
  tabBarLight: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 70,
    borderRadius: 0,
    borderTopWidth: 1,
    borderTopColor: 'rgba(0,0,0,0.06)',
    backgroundColor: '#FFFFFF',
    borderWidth: 0,
    shadowOpacity: 0,
    elevation: 0,
    paddingTop: 6,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  loadingLogo: {
    fontSize: 34,
    fontWeight: '800',
    color: '#fff',
    marginBottom: 22,
    letterSpacing: -0.8,
    textShadowColor: 'rgba(94,168,232,0.45)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 24,
  },
}));

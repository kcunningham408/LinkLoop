import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { DarkTheme, NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { CardStyleInterpolators, createStackNavigator } from '@react-navigation/stack';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import * as Linking from 'expo-linking';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, Dimensions, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { haptic } from './config/haptics';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('screen');

// ============ BACKGROUND PICKER — change BG_INDEX to preview (0-4) ============
const BG_INDEX = 0;
const BG_OPTIONS = [
  // 0 — LL-Midnight: premium deep navy, single smooth ramp (calm, no banding)
  { name: 'LLMidnight',   colors: ['#060B1C', '#0A1330', '#0D1A3E', '#0A1330', '#060B1C'], locs: [0, 0.3, 0.55, 0.8, 1] },
  // 1 — LL-Navy: official LinkLoop deep blue (T1D awareness color)
  { name: 'LLNavy',       colors: ['#0F1F40', '#0D1B3E', '#0F2248', '#0D1B3E', '#0F1F40'], locs: [0, 0.25, 0.5, 0.75, 1] },
  // 2 — LL-Navy deep
  { name: 'LLNavyDeep',   colors: ['#0A1828', '#0F1F40', '#0D1B3E', '#0F1F40', '#0A1828'], locs: [0, 0.3, 0.5, 0.7, 1] },
];
const BG = BG_OPTIONS[BG_INDEX];
// ==============================================================================

const TransparentTheme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: 'transparent', card: 'transparent' },
};

// Import context
import { AuthProvider, useAuth } from './context/AuthContext';
import { BadgeProvider, useBadges } from './context/BadgeContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { ViewingProvider, useViewing } from './context/ViewingContext';

// Import screens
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
import ProfileScreen from './screens/ProfileScreen';
import EmailRequiredScreen from './screens/EmailRequiredScreen';
import SettingsScreen from './screens/SettingsScreen';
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
          CGM: 'glucose/check',
        },
      },
      Insights: 'insights',
      AskLoop: 'askloop',
      GlucoseStory: 'story',
      Alerts: 'alerts',
    },
  },
};

// ── Shared tab icon with Loop Blue active-glow pip ─────────────────
function TabIcon({ iconName, focusedIconName, focused, color }) {
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={focused ? focusedIconName : iconName} size={22} color={color} />
      {focused && (
        <View style={{
          width: 4, height: 4, borderRadius: 2,
          backgroundColor: '#4A7CFF', marginTop: 2,
          shadowColor: '#4A7CFF', shadowOpacity: 0.9, shadowRadius: 6,
          elevation: 3,
        }} />
      )}
    </View>
  );
}

function MainTabs() {
  const { palette } = useTheme();
  const { unreadCount } = useBadges();
  const insets = useSafeAreaInsets();
  return (
    <Tab.Navigator
      sceneContainerStyle={{ backgroundColor: 'transparent' }}
      screenListeners={{ tabPress: () => haptic.light() }}
      screenOptions={({ route }) => {
        return {
          lazy: false,
          tabBarActiveTintColor: '#4A7CFF',
          tabBarInactiveTintColor: 'rgba(255,255,255,0.55)',
          tabBarStyle: [styles.tabBar, { bottom: 16 + insets.bottom }],
          tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
          tabBarBackground: () => (
            Platform.OS === 'ios' ? (
              <BlurView intensity={95} tint="dark" style={StyleSheet.absoluteFill} />
            ) : (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(8,18,36,0.98)' }]} />
            )
          ),
          headerStyle: {
            backgroundColor: 'transparent',
            shadowColor: 'transparent',
            elevation: 0,
          },
          headerTintColor: '#fff',
          headerTitleStyle: { fontWeight: 'bold' },
        };
      }}
    >
      <Tab.Screen
        name="Home"
        component={HomeScreen}
        options={{
          headerShown: false,
          title: 'LinkLoop',
          tabBarLabel: 'Home',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon iconName="home-outline" focusedIconName="home" focused={focused} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="CGM"
        component={CGMScreen}
        options={{
          headerShown: false,
          title: 'My Glucose',
          tabBarLabel: 'CGM',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon iconName="pulse-outline" focusedIconName="pulse" focused={focused} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Circle"
        component={CareCircleScreen}
        options={{
          headerShown: false,
          title: 'Care Circle',
          tabBarLabel: 'Circle',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon iconName="people-outline" focusedIconName="people" focused={focused} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Messages"
        component={MessagesScreen}
        options={{
          headerShown: false,
          title: 'Messages',
          tabBarLabel: 'Messages',
          tabBarBadge: unreadCount > 0 ? unreadCount : undefined,
          tabBarIcon: ({ color, focused }) => (
            <TabIcon iconName="chatbubbles-outline" focusedIconName="chatbubbles" focused={focused} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Profile"
        component={ProfileScreen}
        options={{
          headerShown: false,
          title: 'My Profile',
          tabBarLabel: 'Profile',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon iconName="settings-outline" focusedIconName="settings" focused={focused} color={color} />
          ),
        }}
      />
    </Tab.Navigator>
  );
}

// Loop Member tab nav — sees the warrior's CGM data, can chat & get alerts
function LoopMemberTabs() {
  const { palette } = useTheme();
  const { alertCount, unreadCount } = useBadges();
  const insets = useSafeAreaInsets();
  return (
    <Tab.Navigator
      sceneContainerStyle={{ backgroundColor: 'transparent' }}
      screenListeners={{ tabPress: () => haptic.light() }}
      screenOptions={({ route }) => {
        return {
          lazy: false,
          tabBarActiveTintColor: '#4A7CFF',
          tabBarInactiveTintColor: 'rgba(255,255,255,0.55)',
          tabBarStyle: [styles.tabBar, { bottom: 16 + insets.bottom }],
          tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
          tabBarBackground: () => (
            Platform.OS === 'ios' ? (
              <BlurView intensity={95} tint="dark" style={StyleSheet.absoluteFill} />
            ) : (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(8,18,36,0.98)' }]} />
            )
          ),
          headerStyle: {
            backgroundColor: 'transparent',
            shadowColor: 'transparent',
            elevation: 0,
          },
          headerTintColor: '#fff',
          headerTitleStyle: { fontWeight: 'bold' },
        };
      }}
    >
      <Tab.Screen
        name="Home"
        component={HomeScreen}
        options={{
          headerShown: false,
          title: 'Dashboard',
          tabBarLabel: 'Dashboard',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon iconName="grid-outline" focusedIconName="grid" focused={focused} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Alerts"
        component={AlertsScreen}
        options={{
          headerShown: false,
          title: 'CGM Alerts',
          tabBarLabel: 'Alerts',
          tabBarBadge: alertCount > 0 ? alertCount : undefined,
          tabBarIcon: ({ color, focused }) => (
            <TabIcon iconName="notifications-outline" focusedIconName="notifications" focused={focused} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Circle"
        component={CareCircleScreen}
        options={{
          headerShown: false,
          title: 'Care Circle',
          tabBarLabel: 'Circle',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon iconName="people-outline" focusedIconName="people" focused={focused} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Messages"
        component={MessagesScreen}
        options={{
          headerShown: false,
          title: 'Messages',
          tabBarLabel: 'Messages',
          tabBarBadge: unreadCount > 0 ? unreadCount : undefined,
          tabBarIcon: ({ color, focused }) => (
            <TabIcon iconName="chatbubbles-outline" focusedIconName="chatbubbles" focused={focused} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Profile"
        component={ProfileScreen}
        options={{
          headerShown: false,
          title: 'My Profile',
          tabBarLabel: 'Profile',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon iconName="person-outline" focusedIconName="person" focused={focused} color={color} />
          ),
        }}
      />
    </Tab.Navigator>
  );
}

function AppNavigator() {
  const { isAuthenticated, isLoading, user } = useAuth();
  const { showMemberTabs } = useViewing();

  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        <Text style={styles.loadingLogo}>∞ LinkLoop</Text>
        <ActivityIndicator size="large" color="#4A90D9" />
      </View>
    );
  }

  if (isAuthenticated && user && !user.email) {
    return <EmailRequiredScreen />;
  }

  return (
    <Stack.Navigator screenOptions={{
      headerShown: false,
      cardStyle: { backgroundColor: 'transparent' },
      cardStyleInterpolator: CardStyleInterpolators.forHorizontalIOS,
      transitionSpec: {
        open: { animation: 'timing', config: { duration: 200 } },
        close: { animation: 'timing', config: { duration: 200 } },
      },
    }}>
      {isAuthenticated ? (
        <>
          <Stack.Screen
            name="Main"
            component={showMemberTabs ? LoopMemberTabs : MainTabs}
          />
          <Stack.Screen
            name="Messages"
            component={MessagesScreen}
            options={{
              headerShown: true,
              title: 'Messages',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Supplies"
            component={SuppliesScreen}
            options={{
              headerShown: true,
              title: 'My Supplies',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Chat"
            component={ChatScreen}
            options={{
              headerShown: true,
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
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
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Alerts"
            component={AlertsScreen}
            options={{
              headerShown: true,
              title: 'CGM Alerts',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Insights"
            component={InsightsScreen}
            options={{
              headerShown: true,
              title: 'AI Insights',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Mood"
            component={MoodScreen}
            options={{
              headerShown: true,
              title: 'Mood & Notes',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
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
          <Stack.Screen
            name="WatchSync"
            component={WatchSyncScreen}
            options={{
              headerShown: true,
              title: 'Apple Watch',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Settings"
            component={SettingsScreen}
            options={{
              headerShown: true,
              title: 'Settings',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Achievements"
            component={AchievementsScreen}
            options={{
              headerShown: true,
              title: 'Achievements',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="AskLoop"
            component={AskLoopScreen}
            options={{
              headerShown: true,
              title: 'Ask Loop',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="SiriShortcuts"
            component={SiriShortcutsScreen}
            options={{
              headerShown: true,
              title: Platform.OS === 'ios' ? 'Siri Shortcuts' : 'Voice Shortcuts',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="WeeklyReport"
            component={WeeklyReportScreen}
            options={{
              headerShown: true,
              title: 'Weekly Report',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="GlucoseStory"
            component={GlucoseStoryScreen}
            options={{
              headerShown: true,
              title: 'Glucose Story',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
          <Stack.Screen
            name="Challenges"
            component={ChallengesScreen}
            options={{
              headerShown: true,
              title: 'Challenges',
              headerStyle: { backgroundColor: 'transparent' },
              headerTintColor: '#fff',
              headerTitleStyle: { fontWeight: 'bold' },
            }}
          />
        </>
      ) : (
        <Stack.Screen name="Login" component={LoginScreen} />
      )}
    </Stack.Navigator>
  );
}

function AnimatedBackground() {
  // Premium & simple: one calm static gradient + a single ambient brand glow
  // at the top. (Replaced two infinite Animated loops that constantly
  // color-shifted the background — quieter visuals, less battery.)
  return (
    <>
      {/* Base static gradient */}
      <LinearGradient
        colors={BG.colors}
        locations={BG.locs}
        style={styles.bgGradient}
      />
      {/* Ambient Loop-Blue glow bleeding down from the top */}
      <LinearGradient
        colors={['rgba(74,124,255,0.14)', 'rgba(74,124,255,0.05)', 'transparent']}
        locations={[0, 0.35, 1]}
        style={styles.bgTopGlow}
        pointerEvents="none"
      />
      {/* Faint vignette at the bottom to ground the floating tab bar */}
      <LinearGradient
        colors={['transparent', 'rgba(0,0,0,0.35)']}
        style={styles.bgBottomVignette}
        pointerEvents="none"
      />
    </>
  );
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
        navigationRef.navigate('Main', { screen: 'CGM', params: { openAddModal: true } });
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
          <View style={[styles.root, { backgroundColor: BG.colors[0] }]}>
            <AnimatedBackground />
            <NavigationContainer ref={navigationRef} theme={TransparentTheme} linking={linking}>
              <StatusBar style="light" backgroundColor={BG.colors[0]} />
              <AppNavigator />
              <HealthDisclaimer />
            </NavigationContainer>
            <OfflineBanner />
          </View>
          </ToastProvider>
          </BadgeProvider>
        </ViewingProvider>
      </AuthProvider>
    </ThemeProvider>
    </SafeAreaProvider>
    </ErrorBoundary>
  );
}

// Global error boundary — catches JS crashes and shows the error in production
import { Component, createElement } from 'react';
class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { hasError: false, error: null }; }
  static getDerivedStateFromError(error) { return { hasError: true, error }; }
  componentDidCatch(error, info) { console.error('ErrorBoundary caught:', error, info); }
  render() {
    if (this.state.hasError) {
      return createElement(View, { style: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#1a0000', padding: 30 } },
        createElement(Text, { style: { color: '#ff4444', fontSize: 20, fontWeight: 'bold', marginBottom: 16 } }, 'App Error'),
        createElement(Text, { style: { color: '#ffaaaa', fontSize: 14, textAlign: 'center' } },
          String(this.state.error?.message || this.state.error)),
        createElement(Text, { style: { color: '#ff8888', fontSize: 12, marginTop: 10, textAlign: 'center' } },
          String(this.state.error?.stack || '').slice(0, 500))
      );
    }
    return this.props.children;
  }
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  bgGradient: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: SCREEN_W,
    height: SCREEN_H,
  },
  bgTopGlow: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: SCREEN_W,
    height: SCREEN_H * 0.45,
  },
  bgBottomVignette: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    width: SCREEN_W,
    height: 180,
  },
  tabBar: {
    position: 'absolute',
    bottom: 16,
    left: 20,
    right: 20,
    height: 66,
    borderRadius: 33,
    borderTopWidth: 0,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
    backgroundColor: 'rgba(7,13,28,0.94)',
    paddingBottom: 8,
    paddingTop: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.45,
    shadowRadius: 30,
    elevation: 18,
    overflow: 'hidden',
  },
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
    textShadowColor: 'rgba(74,124,255,0.45)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 24,
  },
});

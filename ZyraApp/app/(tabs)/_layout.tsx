import { Tabs } from 'expo-router';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import AddIcon from '@/assets/icons/Add Icon.svg';
import HomeIcon from '@/assets/icons/Home Icon.svg';
import ProfileIcon from '@/assets/icons/Profile Icon.svg';
import ItemDetailOverlay from '@/components/ItemDetailOverlay';
import { ItemsProvider } from '@/components/ItemsProvider';
import { colors } from '@/theme';

// Figma reference frame is 393x852 — bar height is proportional (73/852) to
// that frame rather than a hardcoded point value, so it scales with screen
// height on other devices.
const TAB_BAR_HEIGHT_RATIO = 73 / 852;

export default function TabsLayout() {
  const { height: windowHeight } = useWindowDimensions();
  const tabBarHeight = windowHeight * TAB_BAR_HEIGHT_RATIO;

  return (
    <ItemsProvider>
      {/* ItemDetailOverlay renders as a sibling of <Tabs>, absolutely
          positioned over this whole wrapper — so it covers the tab bar too,
          matching the old full-screen route's coverage, while still being
          backed by the same ItemsProvider state Home reads from. */}
      <View style={styles.root}>
        <Tabs
          screenOptions={{
            headerShown: false,
            tabBarShowLabel: false,
            tabBarStyle: [styles.tabBar, { height: tabBarHeight }],
          }}
        >
          <Tabs.Screen
            name="index"
            options={{
              title: 'Home',
              // Icons are solid black in the source SVGs — no separate tint
              // color, so active/inactive follows the same convention as every
              // other muted element in the app: full opacity vs. black at 50%.
              tabBarIcon: ({ focused }) => (
                <HomeIcon width={24} height={24} style={{ opacity: focused ? 1 : 0.5 }} />
              ),
            }}
          />
          <Tabs.Screen
            name="add"
            options={{
              title: 'Add Item',
              // The Add icon already bakes in the filled black circle + white
              // plus per the design spec, so it renders as-is, always full
              // opacity — it's an action button, not a selectable tab state.
              tabBarIcon: () => <AddIcon width={38} height={38} />,
            }}
          />
          <Tabs.Screen
            name="profile"
            options={{
              title: 'Profile',
              tabBarIcon: ({ focused }) => (
                <ProfileIcon width={24} height={24} style={{ opacity: focused ? 1 : 0.5 }} />
              ),
            }}
          />
        </Tabs>
        <ItemDetailOverlay />
      </View>
    </ItemsProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  tabBar: {
    backgroundColor: colors.background,
    borderTopWidth: 0,
    paddingTop: 12,
    paddingBottom: 24,
    // Pulls Home/Profile in from the screen edges — the middle "+" tab stays
    // centered regardless since all three still split the bar evenly.
    paddingHorizontal: 32,
  },
});

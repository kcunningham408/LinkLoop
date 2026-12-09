import { ScrollView } from 'react-native';
import ScreenHeader from '../components/ScreenHeader';
import PumpStatusCard from '../components/pump/PumpStatusCard';
import { useViewing } from '../context/ViewingContext';

export default function SharedPumpScreen({ navigation }) {
  const { viewingName, isViewingOther } = useViewing();

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
      <ScreenHeader
        title={viewingName ? `${viewingName}’s pump` : 'Shared pump'}
        subtitle={isViewingOther
          ? 'Values reflect the latest shared upload.'
          : 'Select a Warrior in your Care Circle to view shared pump status.'}
      />
      {isViewingOther && <PumpStatusCard navigation={navigation} sharedDetail />}
    </ScrollView>
  );
}

import re

with open('ios/LinkLoop.xcodeproj/project.pbxproj') as f:
    content = f.read()

# Find all PBXSourcesBuildPhase UUIDs
sources_section = ""
if "/* Begin PBXSourcesBuildPhase section */" in content:
    sources_section = content.split("/* Begin PBXSourcesBuildPhase section */")[1].split("/* End PBXSourcesBuildPhase section */")[0]
    phase_uuids = re.findall(r'(\w{24})\s*/\*\s*Sources\s*\*/', sources_section)
    print(f"PBXSourcesBuildPhase UUIDs: {phase_uuids}")
    for uuid in phase_uuids:
        # Get the files in this phase
        idx = sources_section.find(uuid)
        block = sources_section[idx:sources_section.find("};", idx)+2]
        files = re.findall(r'/\*\s*(.*?)\s*\*/', block)
        src_files = [f for f in files if "in Sources" in f]
        print(f"  Phase {uuid}: {len(src_files)} files -> {src_files[:5]}")

# Find native targets and their build phases
target_section = content.split("/* Begin PBXNativeTarget section */")[1].split("/* End PBXNativeTarget section */")[0]
targets = re.findall(r'(\w{24})\s*/\*\s*(\S+)\s*\*/\s*=\s*\{', target_section)
for uuid, name in targets:
    # Find build phases for this target
    target_block_start = target_section.find(uuid)
    target_block = target_section[target_block_start:target_section.find("\n\t\t};", target_block_start)+5]
    bp_match = re.search(r'buildPhases = \((.*?)\)', target_block, re.DOTALL)
    if bp_match:
        phases = re.findall(r'(\w{24})\s*/\*\s*(.*?)\s*\*/', bp_match.group(1))
        is_sources_phases = [p for p in phases if p[0] in (phase_uuids if sources_section else [])]
        print(f"\nTarget: {name} ({uuid})")
        print(f"  Build phases: {[(n, u) for u, n in phases]}")
        if is_sources_phases:
            print(f"  Has Sources phase: {is_sources_phases}")
        else:
            print(f"  NO matching Sources phase in PBXSourcesBuildPhase!")

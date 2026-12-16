#!/usr/bin/env ruby
# Adds MAJH's Broadcast Upload Extension (screen sharing on iPhone/iPad) to ios/App/App.xcodeproj and gives the
# app and the extension the shared app group. Safe to run again: it does nothing when the target already exists.
#
#   gem install xcodeproj && ruby mobile/scripts/ios-add-broadcast-extension.rb
#
# Sources live in mobile/plugins/screen-broadcast/ios/BroadcastExtension and are copied into ios/App/BroadcastExtension.
require 'fileutils'
require 'xcodeproj'

ROOT = File.expand_path('..', __dir__)
APP_DIR = File.join(ROOT, 'ios', 'App')
SRC = File.join(ROOT, 'plugins', 'screen-broadcast', 'ios', 'BroadcastExtension')
EXT_NAME = 'BroadcastExtension'
APP_ID = 'com.majhevents.app'
EXT_ID = "#{APP_ID}.broadcast"
LIVEKIT_URL = 'https://github.com/livekit/client-sdk-swift.git'
LIVEKIT_MIN = '2.21.0'

project_path = File.join(APP_DIR, 'App.xcodeproj')
project = Xcodeproj::Project.open(project_path)
app = project.targets.find { |t| t.name == 'App' } or abort('App target not found')

# The app: entitlements (app group + push) and every configuration pointing at them
app.build_configurations.each do |c|
  c.build_settings['CODE_SIGN_ENTITLEMENTS'] = 'App/App.entitlements'
end
unless project.main_group['App'].files.any? { |f| f.path == 'App.entitlements' }
  project.main_group['App'].new_reference('App.entitlements')
end

if project.targets.any? { |t| t.name == EXT_NAME }
  puts "#{EXT_NAME} already present"
  project.save
  exit 0
end

# Copy the extension's files next to the app
dest = File.join(APP_DIR, EXT_NAME)
FileUtils.mkdir_p(dest)
%w[SampleHandler.swift Info.plist BroadcastExtension.entitlements].each { |f| FileUtils.cp(File.join(SRC, f), dest) }

ext = project.new_target(:app_extension, EXT_NAME, :ios, '15.0', nil, :swift)
group = project.main_group.new_group(EXT_NAME, EXT_NAME)
handler = group.new_reference('SampleHandler.swift')
group.new_reference('Info.plist')
group.new_reference('BroadcastExtension.entitlements')
ext.add_file_references([handler])

ext.build_configurations.each do |c|
  s = c.build_settings
  s['PRODUCT_BUNDLE_IDENTIFIER'] = EXT_ID
  s['PRODUCT_NAME'] = '$(TARGET_NAME)'
  s['INFOPLIST_FILE'] = "#{EXT_NAME}/Info.plist"
  s['GENERATE_INFOPLIST_FILE'] = 'NO'
  s['CODE_SIGN_ENTITLEMENTS'] = "#{EXT_NAME}/BroadcastExtension.entitlements"
  s['SWIFT_VERSION'] = '5.0'
  s['IPHONEOS_DEPLOYMENT_TARGET'] = '15.0'
  s['TARGETED_DEVICE_FAMILY'] = '1,2'
  s['SKIP_INSTALL'] = 'YES'
  s['LD_RUNPATH_SEARCH_PATHS'] = ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks']
  s['CODE_SIGN_STYLE'] = 'Automatic'
end
# the app's version numbers flow into the extension (App Store requires them to match)
app.build_configurations.each do |c|
  ext_c = ext.build_configurations.find { |e| e.name == c.name }
  %w[MARKETING_VERSION CURRENT_PROJECT_VERSION DEVELOPMENT_TEAM].each do |k|
    ext_c.build_settings[k] = c.build_settings[k] if c.build_settings[k]
  end
end

# LiveKit for the extension (LKSampleHandler)
pkg = project.root_object.package_references.find { |p| p.respond_to?(:repositoryURL) && p.repositoryURL == LIVEKIT_URL }
unless pkg
  pkg = project.new(Xcodeproj::Project::Object::XCRemoteSwiftPackageReference)
  pkg.repositoryURL = LIVEKIT_URL
  pkg.requirement = { 'kind' => 'upToNextMajorVersion', 'minimumVersion' => LIVEKIT_MIN }
  project.root_object.package_references << pkg
end
dep = project.new(Xcodeproj::Project::Object::XCSwiftPackageProductDependency)
dep.package = pkg
dep.product_name = 'LiveKit'
ext.package_product_dependencies << dep
bf = project.new(Xcodeproj::Project::Object::PBXBuildFile)
bf.product_ref = dep
ext.frameworks_build_phase.files << bf

# Build the extension with the app and embed it (Embed Foundation Extensions -> PlugIns)
app.add_dependency(ext)
embed = app.copy_files_build_phases.find { |p| p.name == 'Embed Foundation Extensions' } ||
        app.new_copy_files_build_phase('Embed Foundation Extensions')
embed.symbol_dst_subfolder_spec = :plug_ins
embedded = embed.add_file_reference(ext.product_reference, true)
embedded.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }

project.save
puts "Added #{EXT_NAME} (#{EXT_ID}) with LiveKit and the app group"

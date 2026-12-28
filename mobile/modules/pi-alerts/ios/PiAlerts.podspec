Pod::Spec.new do |s|
  s.name           = 'PiAlerts'
  s.version        = '0.1.0'
  s.summary        = 'Questions of Pi on the lock screen, and answers signed on the phone'
  s.license        = { :type => 'Proprietary' }
  s.author         = 'Ruddir'
  s.homepage       = 'https://example.com'
  s.platforms      = { :ios => '17.0' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = "**/*.swift"
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
